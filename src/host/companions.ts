// Companions for solo rides: three simulated riders on the same road, so a
// solo ride is not empty (pedal-rally's training bots, pZwift's pace
// riders). Each rides a share of your FTP with your own body and bike in
// the same physics, so the share decides who you can ride with: hold 80 %
// and you stay with PIXIE. They slipstream behind each other and you, and
// you behind them. They go into the GPIO rider slots like group riders, so
// the cart draws them and lists them on the leaderboard. Group rides
// switch them off. While you pause, they wait.

import { writeS16 } from '../bridge/live';
import { H2C, PIN, RIDER_BYTES, RIDER_SLOTS, Scene, type Gpio } from '../bridge/layout';
import { encodeText, type Mailbox } from '../bridge/mailbox';
import { draftFactor } from '../physics/draft';
import { RidePhysics, type RiderProfile } from '../physics/ride';
import { readDistanceM } from './group';

export interface CompanionProfile { name: string; jersey: number; ftpShare: number; startM: number; cadenceRpm: number }

export const COMPANIONS: CompanionProfile[] = [
  { name: 'MOSS', jersey: 3, ftpShare: 0.68, startM: 6, cadenceRpm: 84 },
  { name: 'PIXIE', jersey: 1, ftpShare: 0.8, startM: 14, cadenceRpm: 90 },
  { name: 'TURBO', jersey: 2, ftpShare: 0.92, startM: 28, cadenceRpm: 94 },
];
/** rider ids for companions, clear of the room ids the server hands out */
export const COMPANION_ID0 = 200;

interface Rider { id: number; p: CompanionProfile; m: number; physics: RidePhysics; powerW: number }

export class Companions {
  /** drag you save behind them right now, 0..1 */
  draft = 0;
  private riders: Rider[] = [];
  private t = 0;

  constructor(private readonly gpio: Gpio, private readonly mailbox: Mailbox, private readonly profiles = COMPANIONS) {}

  get active(): boolean { return this.riders.length > 0; }

  /** A new ride: line them up just ahead of you and tell the cart their names. */
  start(): void {
    const myM = readDistanceM(this.gpio);
    this.t = 0;
    this.riders = this.profiles.map((p, i) => ({ id: COMPANION_ID0 + i, p, m: myM + p.startM, physics: new RidePhysics(), powerW: 0 }));
    for (const r of this.riders) this.mailbox.send(H2C.RIDER, [r.id, r.p.jersey, ...encodeText(r.p.name, 8)]);
  }

  stop(): void {
    this.riders = [];
    this.draft = 0;
  }

  /** Moves them on (only while you ride) and writes the rider slots. */
  tick(dtS: number, scene: number, gradePct: number, profile: RiderProfile): void {
    if (!this.active) return;
    const myM = readDistanceM(this.gpio);
    if (scene === Scene.RIDING && dtS > 0) {
      this.t += dtS;
      for (const r of this.riders) {
        const others = this.riders.filter((o) => o !== r).map((o) => o.m - r.m);
        // a little surge and ease, and a bit more push uphill, like people
        const wave = 1 + 0.05 * Math.sin(this.t / 9 + r.id);
        const climb = 1 + 0.08 * Math.max(-1, Math.min(1, gradePct / 6));
        r.powerW = profile.ftpW * r.p.ftpShare * wave * climb;
        r.physics.step(r.powerW, gradePct, dtS, profile, draftFactor([...others, myM - r.m]));
        r.m += r.physics.speedMps * dtS;
      }
    }
    const near = this.riders.map((r) => ({ r, rel: r.m - myM })).sort((a, b) => Math.abs(a.rel) - Math.abs(b.rel));
    const g = this.gpio;
    for (let i = 0; i < RIDER_SLOTS; i++) {
      const at = PIN.RIDERS + i * RIDER_BYTES;
      const n = near[i];
      if (!n) { g[at] = 0; continue; }
      g[at] = n.r.id;
      g[at + 1] = n.r.p.jersey;
      writeS16(g, at + 2, n.rel * 10);
      g[at + 4] = Math.min(255, Math.round(n.r.powerW / profile.riderKg * 10));
      g[at + 5] = scene === Scene.RIDING ? Math.round(n.r.p.cadenceRpm / 2) : 0;
    }
    this.draft = scene === Scene.RIDING ? draftFactor(near.map((n) => n.rel)) : 0;
  }
}
