// Climb messages: the host knows the route's profile and where you ride, so
// it announces a climb before it starts ("climb in 200m: 500m 5%") and
// the top; the carts show it as a toast and spend no tokens on it.

import { gradeAt, trackOf, type Track } from '../../server/tracks.mjs';

/** a climb: from this grade (%) on, at least this long (m) */
export const CLIMB = { minPct: 3, minM: 100, stepM: 10, aheadM: 200, dipM: 30 };

export interface Climb { fromM: number; toM: number; pct: number }

/** The climbs of one lap of a track, in metres from the line. */
export function climbsOf(t: Track): Climb[] {
  const lapM = t.km * 1000;
  const out: Climb[] = [];
  let from = -1;
  let flat = 0;
  for (let m = 0; m <= lapM; m += CLIMB.stepM) {
    const up = m < lapM && gradeAt(t, m) >= CLIMB.minPct;
    if (up) {
      if (from < 0) from = m;
      flat = 0;
    } else if (from >= 0 && (m >= lapM || (flat += CLIMB.stepM) > CLIMB.dipM)) {
      // over the top, or the lap ends on the climb (a summit finish)
      const to = m >= lapM ? lapM : m - flat + CLIMB.stepM;
      if (to - from >= CLIMB.minM) {
        // the mean grade from the climb's height gain
        let rise = 0;
        for (let x = from; x < to; x += CLIMB.stepM) rise += gradeAt(t, x) * CLIMB.stepM / 100;
        out.push({ fromM: from, toM: to, pct: Math.round((rise / (to - from)) * 100) });
      }
      from = -1;
      flat = 0;
    }
  }
  return out;
}

/** Rounds a climb's length for the message: 10s below 200 m, else 50s. */
const roundM = (m: number) => (m < 200 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50);

/** Follows your distance on a route and says when a climb comes up and when you are over it. */
export class ClimbCaller {
  private route = 0;
  private climbs: Climb[] = [];
  private lapM = 0;
  /** climbs already called this lap: key lap*100 + index (+ 50 for the top) */
  private said = new Set<number>();

  /** The message for distance `m` (metres) on `route`, or null. */
  at(route: number, m: number): string | null {
    if (route !== this.route) {
      this.route = route;
      const t = trackOf(route);
      this.climbs = t ? climbsOf(t) : [];
      this.lapM = t ? t.km * 1000 : 0;
      this.said.clear();
    }
    if (!this.lapM || m <= 0) return null;
    const lap = Math.floor(m / this.lapM);
    const at = m - lap * this.lapM;
    for (const [i, c] of this.climbs.entries()) {
      const key = lap * 100 + i;
      if (at >= c.fromM - CLIMB.aheadM && at < c.fromM && !this.said.has(key)) {
        this.said.add(key);
        const len = `${roundM(c.toM - c.fromM)}m ${c.pct}%`;
        return `climb in ${roundM(c.fromM - at)}m: ${len}`;
      }
      if (at >= c.toM && at < c.toM + CLIMB.aheadM && this.said.has(key) && !this.said.has(key + 50)) {
        this.said.add(key + 50);
        return 'top! well climbed';
      }
    }
    return null;
  }
}
