// Live ride numbers for the cart HUD and the summary, from one sample a
// second while riding: average, max, normalized power (30 s rolling mean,
// 4th power), energy, climbing, W'bal (Skiba's differential model with
// CP = FTP), the best minute (ramp test) and the time in each power zone.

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
  private readonly window: number[] = [];
  private fourth = 0;
  private fourthN = 0;

  /** One second ridden at `powerW`, `upM` metres higher than the second before. */
  add(powerW: number, ftpW: number, upM = 0): void {
    const p = Math.max(0, powerW);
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
    if (n === 60) this.bestMinuteW = Math.max(this.bestMinuteW, this.window.reduce((a, b) => a + b, 0) / 60);
  }

  get avgW(): number { return this.seconds ? this.energyJ / this.seconds : 0; }
  /** normalized power; the average until 30 s are ridden */
  get npW(): number { return this.fourthN ? (this.fourth / this.fourthN) ** 0.25 : this.avgW; }
  get wbalPct(): number { return (this.wbalJ / W_PRIME_J) * 100; }

  /** H2C.STATS: avg, max, np, kJ, climb m (u16 LE each), W'bal %, best minute (u16), 6 zone shares %. */
  payload(): number[] {
    const u16 = (v: number) => { const x = Math.min(0xffff, Math.max(0, Math.round(v))); return [x & 0xff, x >> 8]; };
    const total = Math.max(1, this.seconds);
    return [
      ...u16(this.avgW), ...u16(this.maxW), ...u16(this.npW), ...u16(this.energyJ / 1000), ...u16(this.gainM),
      Math.round(this.wbalPct), ...u16(this.bestMinuteW),
      ...this.zoneS.map((s) => Math.round((s / total) * 100)),
    ];
  }
}
