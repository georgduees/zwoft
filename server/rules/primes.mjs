// Sprint and climb points (a CritRace rule, docs/crit.md): an
// intermediate sprint across the line in the middle of the race and, on a
// track with a real climb, a climb at its top in the second-to-last lap.
// The first three across get points; the best of each is named in the
// result. Sprinters and puncheurs go for the sprint, climbers for the top
// (crit-bots.mjs asks chase()).

import { gradeAt, profile } from '../tracks.mjs';

export const PRIMES = {
  /** points for the first three across */
  points: [5, 3, 1],
  /** a track has a climb prime only if it gets this steep (%) */
  climbMinGrade: 3,
  /** bots go for a prime from this far before it (m) */
  chaseM: { sprint: 300, climb: 400 },
};

/** The primes of a race on `track` with `laps` laps: [{type, m (race metres)}], in order. */
export function primesOf(track, laps, lapM = track.km * 1000) {
  // a climb race (one lap, rising: u >= 1): the finish on top is the climb
  if (laps === 1 && (track.u ?? 0) >= 1) return [{ type: 'climb', m: lapM }];
  const out = [{ type: 'sprint', m: Math.max(1, Math.floor(laps / 2)) * lapM }];
  let steepest = 0;
  let top = 0;
  let high = -Infinity;
  for (let m = 0; m < lapM; m += 5) {
    steepest = Math.max(steepest, gradeAt(track, m));
    const h = profile(track, m / lapM);
    if (h > high) { high = h; top = m; }
  }
  if (steepest >= PRIMES.climbMinGrade && laps > 1) out.push({ type: 'climb', m: (laps - 2) * lapM + top });
  return out.sort((a, b) => a.m - b.m);
}

/** A new race: nobody has crossed, nobody has points. */
export function reset(race) {
  race.primes = primesOf(race.track, race.laps, race.lapM).map((p) => ({ ...p, by: [] }));
  for (const r of race.riders.values()) { r.sprint = 0; r.climb = 0; }
}

/**
 * Riders moved in one tick, `moves` [{r, before, m}]: the primes crossed, as
 * events {kind: 'prime', type, id, place, points}. Who crossed first within
 * the tick (0.2 s are 2 m) comes first, whatever the order of `moves`.
 */
export function cross(race, moves) {
  const events = [];
  for (const p of race.primes ?? []) {
    if (p.by.length >= PRIMES.points.length) continue;
    const when = ({ before, m }) => (p.m - before) / (m - before);
    const over = moves.filter(({ before, m }) => p.m > before && p.m <= m);
    if (over.length > 1) over.sort((a, b) => when(a) - when(b));
    for (const { r } of over) {
      if (p.by.length >= PRIMES.points.length || p.by.includes(r.id)) continue;
      p.by.push(r.id);
      const points = PRIMES.points[p.by.length - 1];
      r[p.type] = (r[p.type] ?? 0) + points;
      events.push({ kind: 'prime', type: p.type, id: r.id, place: p.by.length, points });
    }
  }
  return events;
}

/** The best of a classification ('sprint' or 'climb'): {id, points} or null. Ties: who scored first. */
export function leader(race, type) {
  let best = null;
  for (const p of race.primes ?? []) {
    if (p.type !== type) continue;
    for (const id of p.by) {
      const pts = race.riders.get(id)?.[type] ?? 0;
      if (!best || pts > best.points) best = { id, points: pts };
    }
  }
  return best;
}

/** The open prime `b` is close to (within chaseM before it), or null. */
export function chase(race, b) {
  for (const p of race.primes ?? []) {
    const to = p.m - b.m;
    if (to > 0 && to <= PRIMES.chaseM[p.type] && p.by.length < PRIMES.points.length) return p.type;
  }
  return null;
}
