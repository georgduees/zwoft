// A calculated effort (RPE, Borg CR10, 1-10) from what the ride measures:
// heart rate as a share of the max (the inner load, slow), the last 30 s of
// power as a share of FTP (the outer load, at once) and W'bal (how empty
// the rider is). Without a heart rate it rests on power and W'bal alone.
// The session load is the RPE summed over the minutes (Foster's sRPE).

/** max heart rate until rides have shown one (a common adult estimate) */
export const HR_MAX_DEFAULT = 185;
/** a learned max below this is taken as an easy ride, not the max */
export const HR_MAX_FLOOR = 170;
/** heart rate readings above this are sensor noise */
const HR_SANE = 230;

const clamp = (v: number) => Math.min(10, Math.max(1, v));

/**
 * RPE (1-10, unrounded) from the 30 s power share of FTP, the heart rate share of
 * its max (0: no heart rate) and W'bal (0-100 %). Heart rate 60 % -> 2, 80 % -> 6,
 * 100 % -> 10; power 55 % FTP -> about 3, 100 % -> about 8, 120 % -> 10.
 */
export function rpeOf(powerShare: number, hrShare: number, wbalPct: number): number {
  const byPower = clamp(((powerShare - 0.3) / 0.9) * 10);
  const byHr = clamp((hrShare - 0.5) * 20);
  const base = hrShare > 0 ? 0.6 * byHr + 0.4 * byPower : byPower;
  // an emptied W' pushes towards 10 (all of W' gone: halfway there)
  return clamp(base + (10 - base) * (1 - wbalPct / 100) * 0.5);
}

/** The max heart rate to rate against: the highest one rides have shown (10 s mean), else the default. */
export function hrMaxOf(learned: number): number {
  return learned > 0 ? Math.max(learned, HR_MAX_FLOOR) : HR_MAX_DEFAULT;
}

/** One ride's effort: call `add` once a ridden second. */
export class Effort {
  /** RPE smoothed over about 10 s */
  rpe = 1;
  /** RPE-minutes so far (sRPE load) */
  load = 0;
  /** the highest 10 s mean heart rate of this ride (to learn the max) */
  hrPeak = 0;
  private readonly hr: number[] = [];

  constructor(readonly hrMax = HR_MAX_DEFAULT) {}

  add(power30W: number, ftpW: number, heartRate: number, wbalPct: number): void {
    const hr = heartRate > 0 && heartRate < HR_SANE ? heartRate : 0;
    if (hr) {
      this.hr.push(hr);
      if (this.hr.length > 10) this.hr.shift();
      if (this.hr.length === 10) this.hrPeak = Math.max(this.hrPeak, this.hr.reduce((a, b) => a + b, 0) / 10);
    }
    const raw = rpeOf(power30W / Math.max(1, ftpW), hr / this.hrMax, wbalPct);
    this.rpe += (raw - this.rpe) * 0.1;
    this.load += this.rpe / 60;
  }
}
