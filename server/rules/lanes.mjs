// Lanes (a CritRace rule, docs/crit.md): three lanes, 0 left, 1 middle,
// 2 right, as in pZwift. Tacks lie on the lane of whoever dropped them;
// only riders on that lane run over them, so switching lanes in time
// dodges them (rewarded with PULL bank). Slipstream counts fully on the
// same lane, half on the next one. Pushing: alongside a rider on the next
// lane you push them on; they save watts, you lose them, and neither of
// you can switch lanes while it lasts.

import { Fx } from '../crit-defs.mjs';

/**
 * `dodgeS`: a lane switch this recent off the tacks' lane counts as a
 * dodge, worth `dodgeJ` of PULL bank. `push`: start within `m` metres
 * on the next lane, it ends past `endM` or after `maxS` seconds.
 */
export const LANES = { n: 3, dodgeS: 2, dodgeJ: 250, push: { m: 1.5, endM: 3, maxS: 12 } };

/** How much slipstream counts between lanes a and b (unknown lane: full). */
export function laneWeight(a, b) {
  if (a === undefined || a === null || b === undefined || b === null) return 1;
  return [1, 0.5, 0][Math.abs(a - b)] ?? 0;
}

/** Wire form of a tack: race metres, lane in the top two bits. */
export const tackWire = (h) => Math.min(16383, Math.max(0, Math.round(h.m))) + h.lane * 16384;
export const tackOf = (v) => ({ m: v & 16383, lane: v >> 14 });

/** A rider switches to `lane` (0-2); not while pushing or pushed. Returns whether it did. */
export function setLane(race, id, lane) {
  const r = race.riders.get(id);
  lane = Math.max(0, Math.min(LANES.n - 1, Math.round(lane)));
  if (!r || r.lane === lane || r.push) return false;
  r.laneFrom = r.lane;
  r.laneT = race.t;
  r.lane = lane;
  return true;
}

/**
 * A rider rides over tacks `h`: on that lane a hit ('hit'), just off it
 * a dodge ('dodge', once per tacks), else nothing (null).
 */
export function overTacks(race, r, h) {
  if (h.lane === r.lane) return 'hit';
  if (r.laneFrom === h.lane && race.t - (r.laneT ?? -Infinity) <= LANES.dodgeS && !h.dodged?.has(r.id)) {
    (h.dodged ??= new Set()).add(r.id);
    return 'dodge';
  }
  return null;
}

/** The rider you could push now: alongside on the next lane, racing, no flat. */
export function pushTarget(race, id) {
  const r = race.riders.get(id);
  if (!r || r.finished !== null || r.flat || r.push) return null;
  let best = null;
  for (const o of race.riders.values()) {
    if (o === r || !o.racing || o.finished !== null || o.flat || o.push) continue;
    const gap = Math.abs(o.m - r.m);
    if (Math.abs(o.lane - r.lane) === 1 && gap <= LANES.push.m && (!best || gap < Math.abs(best.m - r.m))) best = o;
  }
  return best;
}

/** Starts or stops pushing (PUSH action). Returns the events. */
export function push(race, id) {
  const r = race.riders.get(id);
  if (!r || !r.racing) return [];
  if (r.push?.role === 'pushing') return endPush(race, r);
  const o = pushTarget(race, id);
  if (!o) return [];
  const until = race.t + LANES.push.maxS;
  r.push = { role: 'pushing', with: o.id };
  o.push = { role: 'pushed', with: r.id };
  r.fx.set(Fx.PUSHING, until);
  o.fx.set(Fx.PUSHED, until);
  return [{ kind: 'push', id, to: o.id }];
}

function endPush(race, r) {
  const o = race.riders.get(r.push?.with);
  const events = [{ kind: 'pushEnd', id: r.id, to: o?.id ?? null }];
  for (const x of [r, o]) {
    if (!x) continue;
    x.push = null;
    x.fx.delete(Fx.PUSHING);
    x.fx.delete(Fx.PUSHED);
  }
  return events;
}

/** Ends pushes that came apart (too far, finished, a flat, time up). Returns the events. */
export function pushes(race) {
  const events = [];
  for (const r of race.riders.values()) {
    if (r.push?.role !== 'pushing') continue;
    const o = race.riders.get(r.push.with);
    const over = !o || o.push?.with !== r.id || Math.abs(o.m - r.m) > LANES.push.endM
      || r.finished !== null || o.finished !== null || r.flat || o.flat || !(race.fxOf(r.id) & Fx.PUSHING);
    if (over) events.push(...endPush(race, r));
  }
  return events;
}
