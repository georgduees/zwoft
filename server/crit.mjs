// CRIT referee: race phases, laps, item boxes, items, hazards and the
// result. Pure logic without timers or I/O, so the same code can run in
// the browser host (CRIT against bots) and later in the room server
// (CRIT with people). The caller moves the riders (physics, network) and
// reports their race distances; the referee answers with what changed.
// Randomness comes from a seeded generator, so a race replays exactly.
// Item ideas adapted from pedal-rally (reserve, turbo, flat field,
// service/shield, draft) plus kart-racer staples (items weighted by
// place, headwind for the leader); own code.

/** active effects, a bit each */
import { Fx, Item, Phase } from './crit-defs.mjs';
import * as pull from './rules/pull.mjs';
import * as repair from './rules/repair.mjs';
import * as lanes from './rules/lanes.mjs';
import * as primes from './rules/primes.mjs';
import { trackOf } from './tracks.mjs';

export { Fx, Item, Phase };

/** The crit track races default to (cart route number). */
export const DEFAULT_TRACK = 4;
const defaultTrack = trackOf(DEFAULT_TRACK);


export const CRIT = {
  /** the default track's lap and laps (a race takes them from its track) */
  lapM: defaultTrack.km * 1000,
  laps: defaultTrack.crit.laps,
  warmupS: 20,
  countdownS: 5,
  resultS: 12,
  /** after the first person finishes, the others get this long */
  closeS: 60,
  /** after the first bot finishes, people still get this long (nobody stalls the race) */
  botCloseS: 180,
  /** item boxes of the default track, metres into every lap */
  boxesM: defaultTrack.crit.boxesM,
  fxS: { [Fx.TURBO]: 5, [Fx.FLAT]: 6, [Fx.SHIELD]: 8, [Fx.DRAFT]: 6, [Fx.WIND]: 6 },
  /** tacks land this far behind you and stay this long */
  tacksBackM: 8,
  tacksS: 60,
  /** PULL and BOOST (rules/pull.mjs) */
  pull: pull.PULL,
  /** flats and their repair (rules/repair.mjs) */
  repair: repair.REPAIR,
  /** lanes, dodging, pushing (rules/lanes.mjs) */
  lanes: lanes.LANES,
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

/** order(): who races before who warms up, finishers by time, then by distance */
function byRank(a, b) {
  if (a.racing !== b.racing) return a.racing ? -1 : 1;
  if (a.finished !== null || b.finished !== null) {
    if (a.finished === null) return 1;
    if (b.finished === null) return -1;
    return a.finished - b.finished;
  }
  return b.m - a.m;
}

export class CritRace {
  /** `once`: an event race, which stays in its result instead of starting again. */
  /** `track`: the cart route number of a crit track; laps and lap length come from it unless given. */
  constructor({ seed = 1, track = DEFAULT_TRACK, laps, lapM, once = false } = {}) {
    const t = trackOf(track);
    if (!t?.crit) throw new Error(`not a crit track: ${track}`);
    this.random = rng(seed);
    this.once = once;
    this.trackNo = track;
    this.track = t;
    this.laps = laps ?? t.crit.laps;
    this.lapM = lapM ?? t.km * 1000;
    this.boxesM = t.crit.boxesM;
    this.riders = new Map();
    /** sprint and climb primes of this race (rules/primes.mjs) */
    primes.reset(this);
    this.hazards = [];
    this.phase = Phase.OFF;
    this.phaseEnds = 0;
    this.t = 0;
    this.raceStart = 0;
    this.firstFinish = null;
    this.firstHuman = null;
    /** finishing order of the last race: ids */
    this.result = [];
    /** (id) => true: this rider pedals (fixing a flat on the spot); the room or host sets it from cadence */
    this.pedaling = () => true;
  }

  /** Adds a rider; joining during a race means warming up until the next start. */
  join(id, { name = '', bot = false } = {}) {
    const racing = this.phase === Phase.RACE;
    // people start in the middle lane, bots spread over the three
    const lane = bot ? id % lanes.LANES.n : 1;
    this.riders.set(id, { id, name, bot, m: 0, item: Item.NONE, fx: new Map(), finished: null, racing: !racing, tubes: CRIT.repair.tubes, flat: null, lane, laneFrom: lane, laneT: -Infinity, push: null });
    if (this.phase === Phase.OFF) this.setPhase(Phase.WARMUP, CRIT.warmupS);
  }

  /** A rider leaves; who has finished the running race stays in its result (`gone`, until it ends). */
  leave(id) {
    const r = this.riders.get(id);
    if (r && this.phase === Phase.RACE && r.racing && r.finished !== null) r.gone = true;
    else this.riders.delete(id);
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
    return [...this.riders.values()].sort(byRank).map((r) => r.id);
  }

  /** The place in order() (1-based, 0: not here), counted without sorting. */
  placeOf(id) {
    const me = this.riders.get(id);
    if (!me) return 0;
    let place = 1;
    let after = false; // equal riders rank as they joined
    for (const r of this.riders.values()) {
      if (r === me) { after = true; continue; }
      const d = byRank(r, me);
      if (d < 0 || (d === 0 && !after)) place++;
    }
    return place;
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
    if (this.phase !== Phase.RACE) for (const r of this.riders.values()) if (r.gone) this.riders.delete(r.id);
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
    const moves = [];
    const finishers = [];
    const line = this.laps * this.lapM;
    for (const r of field) {
      const m = distances.get(r.id);
      if (m === undefined || r.finished !== null) continue;
      const before = r.m;
      r.m = m;
      if (m <= before) continue;
      // item boxes passed since the last tick
      for (let lap = Math.floor(before / this.lapM); lap <= Math.floor(m / this.lapM); lap++) {
        for (const box of this.boxesM) {
          const at = lap * this.lapM + box;
          if (at > before && at <= m && r.item === Item.NONE && at < this.laps * this.lapM) {
            r.item = this.roll(r.id);
            events.push({ kind: 'item', id: r.id, item: r.item });
          }
        }
      }
      // tacks on the road: only on their lane; just off it is a dodge
      for (const h of this.hazards) {
        if (!h.gone && h.by !== r.id && h.m > before && h.m <= m) {
          const over = lanes.overTacks(this, r, h);
          if (over === 'dodge') {
            r.bank = Math.min(CRIT.pull.capJ, (r.bank ?? 0) + CRIT.lanes.dodgeJ);
            events.push({ kind: 'dodge', id: r.id, by: h.by });
          }
          if (over !== 'hit') continue;
          h.gone = true;
          if (this.fxOf(r.id) & Fx.SHIELD || this.t < (r.graceUntil ?? -Infinity)) continue;
          this.puncture(r);
          events.push({ kind: 'hit', id: r.id, fx: Fx.FLAT, by: h.by });
        }
      }
      moves.push({ r, before, m });
      if (m >= line) {
        // when within the tick (0.2 s are 2 m): a photo finish goes to who was first
        r.finished = this.t - dtS * (m - line) / (m - before);
        r.item = Item.NONE;
        r.flat = null;
        r.fx.clear();
        if (this.firstFinish === null) this.firstFinish = this.t;
        if (!r.bot && this.firstHuman === null) this.firstHuman = this.t;
        finishers.push(r.id);
      }
    }
    events.push(...primes.cross(this, moves));
    for (const id of finishers) events.push({ kind: 'finish', id, place: this.placeOf(id) });
    this.hazards = this.hazards.filter((h) => !h.gone && h.until > this.t);
    events.push(...lanes.pushes(this));
    this.pulls(field, from, dtS);
    events.push(...this.repairs(field, from, dtS));
    const done = field.every((r) => r.finished !== null || r.bot)
      || (this.firstHuman !== null && this.t >= this.firstHuman + CRIT.closeS)
      || (this.firstFinish !== null && this.t >= this.firstFinish + CRIT.botCloseS);
    // nobody left who raced: it ends too, or a late joiner would warm up for ever
    if (this.riders.size && done) {
      this.result = this.order().filter((id) => this.riders.get(id)?.racing);
      this.hazards = [];
      this.setPhase(Phase.RESULT, CRIT.resultS);
      events.push({ kind: 'phase', phase: this.phase });
    }
    return events;
  }

  // rules (rules/*.mjs), as methods
  pulls(field, from, dtS) { pull.pulls(this, field, from, dtS); }
  /** PULL state of a rider: bank 0-100 %, riders on the wheel now. */
  pullOf(id) { return pull.pullOf(this, id); }
  puncture(r) { repair.puncture(this, r); }
  fixed(r) { repair.fixed(this, r); }
  repairs(field, from, dtS) { return repair.repairs(this, field, from, dtS); }
  /** A pump stroke from the timing game (q 0 miss, 1 good, 2 perfect). */
  pump(id, q) { return repair.pump(this, id, q); }
  /** The flat rider you could throw your spare tube to now, or null. */
  throwTarget(id) { return repair.throwTarget(this, id); }
  /** You throw your spare tube (timing: q 0 misses). */
  throwTube(id, q) { return repair.throwTube(this, id, q); }
  /** A rider switches lanes (0-2); not while pushing or pushed. */
  setLane(id, lane) { return lanes.setLane(this, id, lane); }
  /** Starts or stops pushing the rider alongside on the next lane. */
  push(id) { return lanes.push(this, id); }
  /** The best of the sprint or the climb classification: {id, points} or null. */
  primeLeader(type) { return primes.leader(this, type); }
  /** The open prime a rider is close to ('sprint', 'climb') or null. */
  primeAhead(r) { return primes.chase(this, r); }
  /** The rider you could push now, or null. */
  pushTarget(id) { return lanes.pushTarget(this, id); }
  /** Repair state for the HUD: flat % (255 = no flat), spare tubes, 1 if you can throw a tube now. */
  repairOf(id) { return repair.repairOf(this, id); }

  /** GO: everybody in the field starts from the line. */
  start() {
    this.setPhase(Phase.RACE, 0);
    this.raceStart = this.t;
    this.firstFinish = null;
    this.firstHuman = null;
    this.hazards = [];
    for (const r of this.riders.values()) {
      Object.assign(r, { m: 0, item: Item.NONE, finished: null, racing: true, bank: 0, towing: 0, towS: 0, tubes: CRIT.repair.tubes, flat: null, push: null });
      r.fx.clear();
    }
    primes.reset(this);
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

  /** Tacks still on the road, wire form: race metres + lane × 16384 (rules/lanes.mjs tackOf). */
  get tacks() {
    return this.hazards.filter((h) => !h.gone && h.until > this.t).map(lanes.tackWire);
  }

  give(r, fx) {
    r.fx.set(fx, this.t + CRIT.fxS[fx]);
  }

  /** The rider fires the held item, else BOOST (`paid`: a person's, paid from the energy bar; else the bank's). Returns the events (empty if nothing to use). */
  use(id, paid = false) {
    const r = this.riders.get(id);
    if (!r || this.phase !== Phase.RACE || r.finished !== null) return [];
    if (r.item === Item.NONE) {
      // BOOST: a person's paid one, or (bots) the banked pull, all at once
      return paid ? pull.paidBoost(this, r) : pull.boost(this, r);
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
      this.hazards.push({ m: r.m - CRIT.tacksBackM, lane: r.lane, by: id, until: this.t + CRIT.tacksS, gone: false });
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
