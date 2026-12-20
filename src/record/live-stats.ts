// Live ride numbers for the cart HUD and the summary, from one sample a
// second while riding: average, max, normalized power (30 s rolling mean,
// 4th power), energy, climbing, W'bal (Skiba's differential model with
// CP = FTP), the best minute (ramp test), the time in each power zone and
// the calculated effort (RPE and sRPE load, effort.ts).

import { Effort, HR_MAX_DEFAULT } from './effort';

/** Upper bounds of the zones 1-5 as a share of FTP (zone 6 above), as the cart's zr(). */
export const ZONE_TOPS = [0.55, 0.76, 0.91, 1.06, 1.21];
/** W' (anaerobic work capacity) in joules */
export const W_PRIME_J = 20000;

export function zoneOf(powerW: number, ftpW: number): number {
  const r = powerW / Math.max(1, ftpW);
  const i = ZONE_TOPS.findIndex((top) => r < top);
  return i < 0 ? ZONE_TOPS.length : i;
}

export class LiveStats {
  seconds = 0;
  maxW = 0;
  energyJ = 0;
  gainM = 0;
  wbalJ = W_PRIME_J;
  bestMinuteW = 0;
  readonly zoneS = [0, 0, 0, 0, 0, 0];
  /** every ridden second: watts and heart rate (0 = none), for the summary charts */
  readonly powerW: number[] = [];
  readonly heartRate: number[] = [];
  private readonly window: number[] = [];
  private fourth = 0;
  private fourthN = 0;
  readonly effort: Effort;

  /** `hrMaxBpm`: the max heart rate the effort rates against */
  constructor(hrMaxBpm = HR_MAX_DEFAULT) {
    this.effort = new Effort(hrMaxBpm);
  }

  /** One second ridden at `powerW`, `upM` metres higher than the second before. */
  add(powerW: number, ftpW: number, upM = 0, heartRate = 0): void {
    const p = Math.max(0, powerW);
    this.powerW.push(p);
    this.heartRate.push(heartRate);
    this.seconds++;
    this.maxW = Math.max(this.maxW, p);
    this.energyJ += p;
    if (upM > 0) this.gainM += upM;
    const cp = Math.max(1, ftpW);
    this.wbalJ = p > cp
      ? Math.max(0, this.wbalJ - (p - cp))
      : Math.min(W_PRIME_J, this.wbalJ + (W_PRIME_J - this.wbalJ) * (cp - p) / W_PRIME_J);
    this.zoneS[zoneOf(p, ftpW)]! += 1;
    // the last 60 s: 30 s rolling mean for NP, the full minute for the best one
    this.window.push(p);
    if (this.window.length > 60) this.window.shift();
    const n = this.window.length;
    if (n >= 30) {
      const mean30 = this.window.slice(-30).reduce((a, b) => a + b, 0) / 30;
      this.fourth += mean30 ** 4;
      this.fourthN++;
    }
    this.effort.add(this.window.slice(-30).reduce((a, b) => a + b, 0) / Math.min(30, n), ftpW, heartRate, this.wbalPct);
    if (n === 60) this.bestMinuteW = Math.max(this.bestMinuteW, this.window.reduce((a, b) => a + b, 0) / 60);
  }

  get avgW(): number { return this.seconds ? this.energyJ / this.seconds : 0; }
  /** normalized power; the average until 30 s are ridden */
  get npW(): number { return this.fourthN ? (this.fourth / this.fourthN) ** 0.25 : this.avgW; }
  get wbalPct(): number { return (this.wbalJ / W_PRIME_J) * 100; }

  /** H2C.CHART: 64 power (watts / 4) then 64 heart rate bytes, each the mean of its share of the ride. */
  chart(points = 64): number[] {
    const mean = (a: number[], i: number) => {
      const from = Math.floor((i * a.length) / points);
      const to = Math.max(from + 1, Math.floor(((i + 1) * a.length) / points));
      const part = a.slice(from, to);
      return part.length ? part.reduce((x, y) => x + y, 0) / part.length : 0;
    };
    const bytes = (a: number[], scale: number) => Array.from({ length: points }, (_, i) => Math.min(255, Math.round(mean(a, i) / scale)));
    return [...bytes(this.powerW, 4), ...bytes(this.heartRate, 1)];
  }

  /** H2C.STATS: avg, max, np, kJ, climb m (u16 LE each), W'bal %, best minute (u16), 6 zone shares %, RPE 1-10, load (RPE-minutes, u16). */
  payload(): number[] {
    const u16 = (v: number) => { const x = Math.min(0xffff, Math.max(0, Math.round(v))); return [x & 0xff, x >> 8]; };
    const total = Math.max(1, this.seconds);
    return [
      ...u16(this.avgW), ...u16(this.maxW), ...u16(this.npW), ...u16(this.energyJ / 1000), ...u16(this.gainM),
      Math.round(this.wbalPct), ...u16(this.bestMinuteW),
      ...this.zoneS.map((s) => Math.round((s / total) * 100)),
      Math.round(this.effort.rpe), ...u16(this.effort.load),
    ];
  }
}
