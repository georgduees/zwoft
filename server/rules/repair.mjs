// Flats and their repair (a CritRace rule, docs/crit.md): pedal on the
// spot, pump with a timing game, help by stopping or by throwing your
// spare tube.

import { Fx, Phase } from '../crit-defs.mjs';
import { PULL } from './pull.mjs';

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
export const REPAIR = { tubes: 1, tubeS: 10, patchS: 20, graceS: 10, pump: [-5, 8, 12], pumpGapS: 0.35, helpM: 5, helpPct: 4, throwBackM: 10, throwAheadM: 5, throwJ: 500, throwPct: 10, motoS: 45 };

/** A puncture: the spare tube goes in if there is one, else a patch. */
export function puncture(race, r) {
  const patch = (r.tubes ?? 0) === 0;
  if (!patch) r.tubes--;
  r.flat = { pct: 0, patch, pumpAt: -Infinity };
  r.fx.set(Fx.FLAT, Infinity);
}

export function fixed(race, r) {
  r.flat = null;
  r.graceUntil = race.t + REPAIR.graceS;
  r.fx.delete(Fx.FLAT);
}

/** Repair progress: pedalling on the spot and riders stopped beside you; the
 * neutral service motorbike brings a spare tube to whoever rode `motoS`
 * seconds without one. Returns 'fixed' and 'moto' events. */
export function repairs(race, field, from, dtS) {
  const R = REPAIR;
  const events = [];
  if (dtS <= 0) return events;
  const stopped = field.filter((o) => o.finished === null && !o.flat && Math.abs(o.m - (from.get(o.id) ?? o.m)) / dtS < 1.4);
  for (const r of field) {
    if (r.tubes > 0 || r.flat || r.finished !== null) r.motoAt = null;
    else if (r.motoAt == null) r.motoAt = race.t + R.motoS;
    else if (race.t >= r.motoAt) {
      r.tubes = 1;
      r.motoAt = null;
      events.push({ kind: 'moto', id: r.id });
    }
    if (!r.flat) continue;
    if (race.pedaling(r.id)) r.flat.pct += (100 / (r.flat.patch ? R.patchS : R.tubeS)) * dtS;
    r.flat.pct += stopped.filter((o) => o !== r && Math.abs(o.m - r.m) <= R.helpM).length * R.helpPct * dtS;
    if (r.flat.pct >= 100) {
      fixed(race, r);
      events.push({ kind: 'fixed', id: r.id });
    }
  }
  return events;
}

/** A pump stroke from the timing game (q 0 miss, 1 good, 2 perfect). */
export function pump(race, id, q) {
  const r = race.riders.get(id);
  const R = REPAIR;
  if (!r?.flat || race.phase !== Phase.RACE || race.t - r.flat.pumpAt < R.pumpGapS) return [];
  r.flat.pumpAt = race.t;
  r.flat.pct = Math.max(0, r.flat.pct + R.pump[Math.max(0, Math.min(2, q))]);
  if (r.flat.pct < 100) return [];
  fixed(race, r);
  return [{ kind: 'fixed', id }];
}

/** The flat rider you could throw your spare tube to now, or null. */
export function throwTarget(race, id) {
  const r = race.riders.get(id);
  const R = REPAIR;
  if (!r || race.phase !== Phase.RACE || r.flat || r.finished !== null || !(r.tubes > 0)) return null;
  let best = null;
  for (const o of race.riders.values()) {
    const gap = o.m - r.m;
    if (o === r || !o.flat || !o.racing || gap > R.throwBackM || gap < -R.throwAheadM) continue;
    if (!best || Math.abs(gap) < Math.abs(best.m - r.m)) best = o;
  }
  return best;
}

/** You throw your spare tube (timing: q 0 misses). A hit: he gets a tube (a patch job becomes a tube job), you earn PULL bank. */
export function throwTube(race, id, q) {
  const r = race.riders.get(id);
  const to = throwTarget(race, id);
  if (!r || !to) return [];
  const R = REPAIR;
  r.tubes--;
  const hit = q > 0;
  if (hit) {
    if (to.flat.patch) {
      to.flat.patch = false;
      to.flat.pct = Math.min(99, to.flat.pct + R.throwPct);
    } else to.tubes = (to.tubes ?? 0) + 1;
    r.bank = Math.min(PULL.capJ, (r.bank ?? 0) + R.throwJ);
  }
  return [{ kind: 'throw', id, to: to.id, hit }];
}

/** Repair state for the HUD: flat % (255 = no flat), spare tubes, 1 if you can throw a tube now. */
export function repairOf(race, id) {
  const r = race.riders.get(id);
  return [r?.flat ? Math.min(100, Math.floor(r.flat.pct)) : 255, r?.tubes ?? 0, throwTarget(race, id) ? 1 : 0];
}

