// PULL and BOOST (a CritRace rule, docs/crit.md): who gives slipstream
// banks part of the watts the rider on the wheel saves (the bots spend
// the bank as BOOST) and counts the seconds with riders on the wheel
// (towS: help points in a cup). People pay their BOOST from their energy
// bar on the host (src/host/energy.ts): a fixed boostS.

import { Fx } from '../crit-defs.mjs';
import { laneWeight } from './lanes.mjs';

/**
 * PULL: who gives slipstream earns half of the watts the rider on his
 * wheel saves (J, up to capJ); USE with no item spends it all as BOOST
 * (+25 % for bank / rateW seconds, at least minJ).
 */
export const PULL = { maxM: 4, share: 0.5, capJ: 1500, minJ: 250, rateW: 62.5, cda: 0.32, boostS: 10 };

/**
 * Slipstream bookkeeping: every rider on a wheel (up to pull.maxM) saves
 * aero watts (full on the same lane, half from the next); the rider in
 * front banks pull.share of them.
 */
export function pulls(race, field, from, dtS) {
  const P = PULL;
  const live = field.filter((r) => r.finished === null);
  for (const r of live) r.towing = 0;
  if (dtS <= 0) return;
  for (const f of live) {
    const v = (f.m - (from.get(f.id) ?? f.m)) / dtS;
    if (v < 3) continue;
    let front = null;
    for (const o of live) {
      const gap = o.m - f.m;
      if (o !== f && gap > 0 && gap <= P.maxM && laneWeight(o.lane, f.lane) > 0 && (!front || gap < front.m - f.m)) front = o;
    }
    if (!front) continue;
    const gap = front.m - f.m;
    const savedW = 0.5 * 1.225 * P.cda * v ** 3 * 0.25 * Math.exp(-Math.max(gap - 0.5, 0) / 6) * laneWeight(front.lane, f.lane);
    front.bank = Math.min(P.capJ, (front.bank ?? 0) + P.share * savedW * dtS);
    front.towing++;
  }
  for (const r of live) if (r.towing) r.towS = (r.towS ?? 0) + dtS;
}


/** PULL state of a rider: bank 0-100 %, riders on the wheel now. */
export function pullOf(race, id) {
  const r = race.riders.get(id);
  return { pct: Math.round(((r?.bank ?? 0) / PULL.capJ) * 100), towing: r?.towing ?? 0 };
}


/** USE without an item: the whole bank as BOOST. Returns the events (empty with too little banked). */
export function boost(race, r) {
  const bank = r.bank ?? 0;
  if (bank < PULL.minJ || race.fxOf(r.id) & Fx.BOOST) return [];
  r.bank = 0;
  r.fx.set(Fx.BOOST, race.t + bank / PULL.rateW);
  return [{ kind: 'boost', id: r.id, s: bank / PULL.rateW }];
}


/** A person's BOOST, paid from the energy bar on the host: boostS seconds. Returns the events (empty while one runs). */
export function paidBoost(race, r) {
  if (race.fxOf(r.id) & Fx.BOOST) return [];
  r.fx.set(Fx.BOOST, race.t + PULL.boostS);
  return [{ kind: 'boost', id: r.id, s: PULL.boostS }];
}
