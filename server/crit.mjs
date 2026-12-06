// CRIT referee: race phases, laps, item boxes, items, hazards and the
// result. Pure logic without timers or I/O, so the same code can run in
// the browser host (CRIT against bots) and later in the room server
// (CRIT with people). The caller moves the riders (physics, network) and
// reports their race distances; the referee answers with what changed.
// Randomness comes from a seeded generator, so a race replays exactly.
// Item ideas adapted from pedal-rally (reserve, turbo, flat field,
// service/shield, draft) plus kart-racer staples (items weighted by
// place, headwind for the leader); own code.

export const Phase = { OFF: 0, WARMUP: 1, COUNTDOWN: 2, RACE: 3, RESULT: 4 };
export const Item = { NONE: 0, TURBO: 1, TACKS: 2, SHIELD: 3, DRAFT: 4, WIND: 5 };
/** active effects, a bit each */
export const Fx = { TURBO: 1, FLAT: 2, SHIELD: 4, DRAFT: 8, WIND: 16, BOOST: 32 };

export const CRIT = {
  lapM: 1600,
  laps: 3,
  warmupS: 20,
  countdownS: 5,
  resultS: 12,
  /** after the first person finishes, the others get this long */
  closeS: 60,
  /** after the first bot finishes, people still get this long (nobody stalls the race) */
  botCloseS: 180,
  /** item boxes, metres into every lap */
  boxesM: [200, 600, 1000, 1400],
  fxS: { [Fx.TURBO]: 5, [Fx.FLAT]: 6, [Fx.SHIELD]: 8, [Fx.DRAFT]: 6, [Fx.WIND]: 6 },
  /** tacks land this far behind you and stay this long */
  tacksBackM: 8,
  tacksS: 60,
  /**
   * PULL: who gives slipstream earns half of the watts the rider on his
   * wheel saves (J, up to capJ); USE with no item spends it all as BOOST
   * (+25 % for bank / rateW seconds, at least minJ).
   */
  pull: { maxM: 4, share: 0.5, capJ: 1500, minJ: 250, rateW: 62.5, cda: 0.32 },
  /**
   * Flats are repaired, not timed: you stand, the trainer goes light.
   * Easy pedalling on the spot fits the spare tube in tubeS seconds (or
   * patches in patchS without one); after a repair graceS seconds without
   * a new flat; pump strokes (timing game) add
   * pump[q] % (q 0 miss, 1 good, 2 perfect), at most one per pumpGapS;
   * somebody stopped beside you (helpM, < 1.4 m/s) adds helpPct %/s.
   * Riding past a flat rider (throwBackM behind to throwAheadM ahead)
   * you may throw him your spare tube (timing): a hit gives him a tube
   * and you throwJ of PULL bank.
   */
  repair: { tubes: 1, tubeS: 10, patchS: 20, graceS: 10, pump: [-5, 8, 12], pumpGapS: 0.35, helpM: 5, helpPct: 4, throwBackM: 10, throwAheadM: 5, throwJ: 500, throwPct: 10 },
};

/** Item odds by place: front (first third), middle, back. Order: TURBO, TACKS, SHIELD, DRAFT, WIND. */
const ODDS = [
  [2, 2, 4, 2, 0],
  [3, 1, 2, 3, 1],
  [4, 1, 1, 3, 2],
];

/** Seconds left for the one-byte wire field: up to 200 s as is, longer as 200 + minutes (≤ 55 min). */
export function leftWire(left) {
  return left <= 200 ? left : Math.min(255, 200 + Math.ceil(left / 60));
}

/** mulberry32: small, fast, good enough for games */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class CritRace {
  /** `once`: an event race, which stays in its result instead of starting again. */
  constructor({ seed = 1, laps = CRIT.laps, lapM = CRIT.lapM, once = false } = {}) {
    this.random = rng(seed);
    this.once = once;
    this.laps = laps;
    this.lapM = lapM;
    this.riders = new Map();
    this.hazards = [];
    this.phase = Phase.OFF;
    this.phaseEnds = 0;
    this.t = 0;
    this.raceStart = 0;
    this.firstFinish = null;
    this.firstHuman = null;
    /** finishing order of the last race: ids */
    this.result = [];
    /** (id) => true: this rider rides around tacks (skilled bots set it) */
    this.dodge = () => false;
    /** (id) => true: this rider pedals (fixing a flat on the spot); the room or host sets it from cadence */
    this.pedaling = () => true;
  }

  /** Adds a rider; joining during a race means warming up until the next start. */
  join(id, { name = '', bot = false } = {}) {
    const racing = this.phase === Phase.RACE;
    this.riders.set(id, { id, name, bot, m: 0, item: Item.NONE, fx: new Map(), finished: null, racing: !racing, tubes: CRIT.repair.tubes, flat: null });
    if (this.phase === Phase.OFF) this.setPhase(Phase.WARMUP, CRIT.warmupS);
  }

  leave(id) {
    this.riders.delete(id);
  }

  setPhase(phase, seconds) {
    this.phase = phase;
    this.phaseEnds = this.t + seconds;
  }

  /** Seconds until the phase ends (warm-up, countdown, result). */
  get left() {
    return this.phaseEnds === Infinity ? 0 : Math.max(0, Math.ceil(this.phaseEnds - this.t));
  }

  /** Active effect bits of a rider. */
  fxOf(id) {
    const r = this.riders.get(id);
    let bits = 0;
    if (r) for (const [fx, until] of r.fx) if (until > this.t) bits |= fx;
    return bits;
  }

  lapOf(id) {
    const r = this.riders.get(id);
    return r ? Math.min(this.laps, Math.floor(Math.max(r.m, 0) / this.lapM) + 1) : 0;
  }

  /** Race order: finishers by time, then by distance; warm-up riders last. */
  order() {
    return [...this.riders.values()].sort((a, b) => {
      if (a.racing !== b.racing) return a.racing ? -1 : 1;
      if (a.finished !== null || b.finished !== null) {
        if (a.finished === null) return 1;
        if (b.finished === null) return -1;
        return a.finished - b.finished;
      }
      return b.m - a.m;
    }).map((r) => r.id);
  }

  placeOf(id) {
    return this.order().indexOf(id) + 1;
  }

  /**
   * Advances the race to time `t` (s) with the riders' race distances
   * (metres since the start line; ignored outside the race). Returns
   * events: {kind: 'phase'|'item'|'hit'|'finish'|'use', id, ...}.
   */
  tick(t, distances) {
    this.t = t;
    const events = [];
    if (this.phase === Phase.OFF) return events;
    if (this.phase !== Phase.RACE && this.t >= this.phaseEnds) {
      if (this.phase === Phase.WARMUP) this.setPhase(Phase.COUNTDOWN, CRIT.countdownS);
      else if (this.phase === Phase.COUNTDOWN) this.start();
      else if (this.once) this.phaseEnds = Infinity;
      else this.setPhase(Phase.WARMUP, CRIT.warmupS);
      if (this.phaseEnds !== Infinity) events.push({ kind: 'phase', phase: this.phase });
    }
    const dtS = Math.max(0, t - (this.lastT ?? t));
    this.lastT = t;
    if (this.phase !== Phase.RACE) return events;
    const field = [...this.riders.values()].filter((r) => r.racing);
    const from = new Map(field.map((r) => [r.id, r.m]));
    for (const r of field) {
      const m = distances.get(r.id);
      if (m === undefined || r.finished !== null) continue;
      const before = r.m;
      r.m = m;
      if (m <= before) continue;
      // item boxes passed since the last tick
      for (let lap = Math.floor(before / this.lapM); lap <= Math.floor(m / this.lapM); lap++) {
        for (const box of CRIT.boxesM) {
          const at = lap * this.lapM + box;
          if (at > before && at <= m && r.item === Item.NONE && at < this.laps * this.lapM) {
            r.item = this.roll(r.id);
            events.push({ kind: 'item', id: r.id, item: r.item });
          }
        }
      }
      // tacks on the road
      for (const h of this.hazards) {
        if (!h.gone && h.by !== r.id && h.m > before && h.m <= m) {
          // a rider who spots them rides around; they stay for the next
          if (this.dodge(r.id)) continue;
          h.gone = true;
          if (this.fxOf(r.id) & Fx.SHIELD || this.t < (r.graceUntil ?? -Infinity)) continue;
          this.puncture(r);
          events.push({ kind: 'hit', id: r.id, fx: Fx.FLAT, by: h.by });
        }
      }
      if (m >= this.laps * this.lapM) {
        r.finished = this.t;
        r.item = Item.NONE;
        r.flat = null;
        r.fx.clear();
        if (this.firstFinish === null) this.firstFinish = this.t;
        if (!r.bot && this.firstHuman === null) this.firstHuman = this.t;
        events.push({ kind: 'finish', id: r.id, place: this.placeOf(r.id) });
      }
    }
    this.hazards = this.hazards.filter((h) => !h.gone && h.until > this.t);
    this.pulls(field, from, dtS);
    events.push(...this.repairs(field, from, dtS));
    const done = field.every((r) => r.finished !== null || r.bot)
      || (this.firstHuman !== null && this.t >= this.firstHuman + CRIT.closeS)
      || (this.firstFinish !== null && this.t >= this.firstFinish + CRIT.botCloseS);
    if (field.length && done) {
      this.result = this.order().filter((id) => this.riders.get(id)?.racing);
      this.hazards = [];
      this.setPhase(Phase.RESULT, CRIT.resultS);
      events.push({ kind: 'phase', phase: this.phase });
    }
    return events;
  }

  /**
   * Slipstream bookkeeping: every rider on a wheel (up to pull.maxM) saves
   * aero watts; the rider in front banks pull.share of them.
   */
  pulls(field, from, dtS) {
    const P = CRIT.pull;
    const live = field.filter((r) => r.finished === null);
    for (const r of live) r.towing = 0;
    if (dtS <= 0) return;
    for (const f of live) {
      const v = (f.m - (from.get(f.id) ?? f.m)) / dtS;
      if (v < 3) continue;
      let front = null;
      for (const o of live) {
        const gap = o.m - f.m;
        if (o !== f && gap > 0 && gap <= P.maxM && (!front || gap < front.m - f.m)) front = o;
      }
      if (!front) continue;
      const gap = front.m - f.m;
      const savedW = 0.5 * 1.225 * P.cda * v ** 3 * 0.25 * Math.exp(-Math.max(gap - 0.5, 0) / 6);
      front.bank = Math.min(P.capJ, (front.bank ?? 0) + P.share * savedW * dtS);
      front.towing++;
    }
  }

  /** A puncture: the spare tube goes in if there is one, else a patch. */
  puncture(r) {
    const patch = (r.tubes ?? 0) === 0;
    if (!patch) r.tubes--;
    r.flat = { pct: 0, patch, pumpAt: -Infinity };
    r.fx.set(Fx.FLAT, Infinity);
  }

  fixed(r) {
    r.flat = null;
    r.graceUntil = this.t + CRIT.repair.graceS;
    r.fx.delete(Fx.FLAT);
  }

  /** Repair progress: pedalling on the spot and riders stopped beside you. Returns 'fixed' events. */
  repairs(field, from, dtS) {
    const R = CRIT.repair;
    const events = [];
    if (dtS <= 0) return events;
    const stopped = field.filter((o) => o.finished === null && !o.flat && Math.abs(o.m - (from.get(o.id) ?? o.m)) / dtS < 1.4);
    for (const r of field) {
      if (!r.flat) continue;
      if (this.pedaling(r.id)) r.flat.pct += (100 / (r.flat.patch ? R.patchS : R.tubeS)) * dtS;
      r.flat.pct += stopped.filter((o) => o !== r && Math.abs(o.m - r.m) <= R.helpM).length * R.helpPct * dtS;
      if (r.flat.pct >= 100) {
        this.fixed(r);
        events.push({ kind: 'fixed', id: r.id });
      }
    }
    return events;
  }

  /** A pump stroke from the timing game (q 0 miss, 1 good, 2 perfect). */
  pump(id, q) {
    const r = this.riders.get(id);
    const R = CRIT.repair;
    if (!r?.flat || this.phase !== Phase.RACE || this.t - r.flat.pumpAt < R.pumpGapS) return [];
    r.flat.pumpAt = this.t;
    r.flat.pct = Math.max(0, r.flat.pct + R.pump[Math.max(0, Math.min(2, q))]);
    if (r.flat.pct < 100) return [];
    this.fixed(r);
    return [{ kind: 'fixed', id }];
  }

  /** The flat rider you could throw your spare tube to now, or null. */
  throwTarget(id) {
    const r = this.riders.get(id);
    const R = CRIT.repair;
    if (!r || this.phase !== Phase.RACE || r.flat || r.finished !== null || !(r.tubes > 0)) return null;
    let best = null;
    for (const o of this.riders.values()) {
      const gap = o.m - r.m;
      if (o === r || !o.flat || !o.racing || gap > R.throwBackM || gap < -R.throwAheadM) continue;
      if (!best || Math.abs(gap) < Math.abs(best.m - r.m)) best = o;
    }
    return best;
  }

  /** You throw your spare tube (timing: q 0 misses). A hit: he gets a tube (a patch job becomes a tube job), you earn PULL bank. */
  throwTube(id, q) {
    const r = this.riders.get(id);
    const to = this.throwTarget(id);
    if (!r || !to) return [];
    const R = CRIT.repair;
    r.tubes--;
    const hit = q > 0;
    if (hit) {
      if (to.flat.patch) {
        to.flat.patch = false;
        to.flat.pct = Math.min(99, to.flat.pct + R.throwPct);
      } else to.tubes = (to.tubes ?? 0) + 1;
      r.bank = Math.min(CRIT.pull.capJ, (r.bank ?? 0) + R.throwJ);
    }
    return [{ kind: 'throw', id, to: to.id, hit }];
  }

  /** Repair state for the HUD: flat % (255 = no flat), spare tubes, 1 if you can throw a tube now. */
  repairOf(id) {
    const r = this.riders.get(id);
    return [r?.flat ? Math.min(100, Math.floor(r.flat.pct)) : 255, r?.tubes ?? 0, this.throwTarget(id) ? 1 : 0];
  }

  /** PULL state of a rider: bank 0-100 %, riders on the wheel now. */
  pullOf(id) {
    const r = this.riders.get(id);
    return { pct: Math.round(((r?.bank ?? 0) / CRIT.pull.capJ) * 100), towing: r?.towing ?? 0 };
  }

  /** GO: everybody in the field starts from the line. */
  start() {
    this.setPhase(Phase.RACE, 0);
    this.raceStart = this.t;
    this.firstFinish = null;
    this.firstHuman = null;
    this.hazards = [];
    for (const r of this.riders.values()) {
      Object.assign(r, { m: 0, item: Item.NONE, finished: null, racing: true, bank: 0, towing: 0, tubes: CRIT.repair.tubes, flat: null });
      r.fx.clear();
    }
  }

  roll(id) {
    const n = Math.max(1, [...this.riders.values()].filter((r) => r.racing).length);
    const third = Math.min(2, Math.floor(((this.placeOf(id) - 1) / n) * 3));
    const odds = ODDS[third];
    let x = this.random() * odds.reduce((a, b) => a + b, 0);
    for (let i = 0; i < odds.length; i++) {
      x -= odds[i];
      if (x < 0) return i + 1;
    }
    return Item.TURBO;
  }

  /** Tacks still on the road: race metres. */
  get tacks() {
    return this.hazards.filter((h) => !h.gone && h.until > this.t).map((h) => h.m);
  }

  give(r, fx) {
    r.fx.set(fx, this.t + CRIT.fxS[fx]);
  }

  /** The rider fires the held item. Returns the events (empty if nothing to use). */
  use(id) {
    const r = this.riders.get(id);
    if (!r || this.phase !== Phase.RACE || r.finished !== null) return [];
    if (r.item === Item.NONE) {
      // BOOST: the banked pull, all at once
      const bank = r.bank ?? 0;
      if (bank < CRIT.pull.minJ || this.fxOf(id) & Fx.BOOST) return [];
      r.bank = 0;
      r.fx.set(Fx.BOOST, this.t + bank / CRIT.pull.rateW);
      return [{ kind: 'boost', id, s: bank / CRIT.pull.rateW }];
    }
    const item = r.item;
    r.item = Item.NONE;
    const events = [{ kind: 'use', id, item }];
    if (item === Item.TURBO) this.give(r, Fx.TURBO);
    else if (item === Item.DRAFT) this.give(r, Fx.DRAFT);
    else if (item === Item.SHIELD) {
      if (r.flat) this.fixed(r); // the shield doubles as roadside service
      r.fx.delete(Fx.WIND);
      this.give(r, Fx.SHIELD);
    } else if (item === Item.TACKS) {
      this.hazards.push({ m: r.m - CRIT.tacksBackM, by: id, until: this.t + CRIT.tacksS, gone: false });
    } else if (item === Item.WIND) {
      const leader = this.order().map((i) => this.riders.get(i)).find((o) => o.racing && o.finished === null);
      if (leader && leader.id !== id && !(this.fxOf(leader.id) & Fx.SHIELD)) {
        this.give(leader, Fx.WIND);
        events.push({ kind: 'hit', id: leader.id, fx: Fx.WIND, by: id });
      }
    }
    return events;
  }
}
