// The feed zone (docs/crit.md): once a lap from the second, on the flattest
// stretch of the track (feedZoneM), a musette is held out: grab it with a
// timing press (the cart's timing bar, shown as FOOD!) for a bottle and a
// bar more (at most the starting kit). Missed is gone. Yours alone, run by
// your host against bots and in rooms alike.

import { Phase } from '../../server/crit.mjs';
import { feedZoneM, trackOf } from '../../server/tracks.mjs';

export const FEED = {
  /** the window: metres before and after the feed point */
  beforeM: 25,
  afterM: 5,
  fromLap: 2,
} as const;

export class FeedZone {
  /** the musette is in reach now */
  active = false;
  /** the last lap whose musette was grabbed or missed */
  private lapDone = 0;
  private track = 0;
  private feedM = 0;

  /** A new race: every lap has its musette again. */
  reset(): void {
    this.active = false;
    this.lapDone = 0;
  }

  /** Where you are; tells when the window opens, closes, or was passed without a grab ('missed'). */
  update(phase: number, raceM: number, route: number): 'open' | 'close' | 'missed' | null {
    const t = trackOf(route);
    if (!t?.crit || phase !== Phase.RACE) return this.close();
    if (route !== this.track) { this.track = route; this.feedM = feedZoneM(t); }
    const lapM = t.km * 1000;
    const lap = Math.floor(Math.max(raceM, 0) / lapM) + 1;
    const pos = raceM - (lap - 1) * lapM;
    const reach = lap >= FEED.fromLap && lap <= t.crit.laps && this.lapDone < lap && pos >= this.feedM - FEED.beforeM;
    if (reach && pos <= this.feedM + FEED.afterM) {
      if (this.active) return null;
      this.active = true;
      return 'open';
    }
    if (this.active && reach) {
      this.lapDone = lap;
      this.active = false;
      return 'missed';
    }
    return this.close();
  }

  /** A timing press in the window (q 0 miss, 1 good, 2 perfect): true when grabbed. */
  grab(q: number, raceM: number, route: number): boolean {
    const t = trackOf(route);
    this.active = false;
    this.lapDone = t ? Math.floor(Math.max(raceM, 0) / (t.km * 1000)) + 1 : this.lapDone + 1;
    return q > 0;
  }

  private close(): 'close' | null {
    const was = this.active;
    this.active = false;
    return was ? 'close' : null;
  }
}
