// The rider when no sensor says otherwise (moved here from the ride engine
// of the carts): holds about 88 rpm, pushes harder when the gear drags the
// legs down and eases off when they spin, so a bigger gear means more watts
// and more speed; follows the workout's ERG target when there is one. Only
// what no sensor delivers is filled in: power, cadence (from speed and gear,
// also under a real power meter) and heart rate (from the power).

import type { LiveSensors } from '../bridge/live';
import { gearRatio } from './gears';

/** wheel circumference, m */
const WHEEL_M = 2.1;
const CADENCE_RPM = 88;
const HR_REST = 95;
const HR_MAX = 190;

export interface DemoInput {
  speedKmh: number;
  /** virtual gear 1..24 */
  gear: number;
  /** ERG target of a workout, 0 = ride freely */
  targetW: number;
  ftpW: number;
  /** which values come from real sensors */
  has: { power: boolean; cadence: boolean; heartRate: boolean };
}

export class DemoRider {
  powerW = 0;
  heartRate = HR_REST;
  private effortW = 0;
  private t = 0;

  constructor(private readonly noise: () => number = Math.random) {}

  reset(ftpW: number): void {
    this.powerW = 0;
    this.heartRate = HR_REST;
    this.effortW = ftpW * 0.7;
    this.t = 0;
  }

  /** Cadence the legs turn at this speed in this gear. */
  static cadence(speedKmh: number, gear: number): number {
    return (speedKmh / 3.6 / (WHEEL_M * gearRatio(gear || 1))) * 60;
  }

  /** `live` with what no sensor delivers filled in, `dt` seconds on. */
  step(live: LiveSensors, input: DemoInput, dt: number): LiveSensors {
    const { ftpW, has } = input;
    this.t += dt;
    const legs = DemoRider.cadence(input.speedKmh, input.gear);
    const out = { ...live };
    if (!has.power) {
      const push = CADENCE_RPM + 4 * Math.sin((this.t / 20) * 2 * Math.PI) - legs;
      this.effortW = Math.min(Math.max(this.effortW + push * 1.2 * dt, 30), ftpW * 1.4);
      const target = input.targetW > 0 ? input.targetW : Math.min(Math.max(this.effortW + push * 10, 0), ftpW * 1.6);
      const ease = 1 - 0.95 ** (60 * dt);
      this.powerW = Math.max(0, this.powerW + (target - this.powerW) * ease + (this.noise() * 4 - 2) * Math.min(1, 60 * dt));
      out.powerW = Math.round(this.powerW);
    }
    const watts = out.powerW;
    // (a trainer that reports no cadence sends 0 while you push)
    if (!has.cadence || (live.cadenceRpm === 0 && watts >= 5)) out.cadenceRpm = watts < 5 ? 0 : Math.round(Math.min(Math.max(legs, 0), 140));
    if (!has.heartRate) {
      const goal = Math.min(HR_REST + (watts / Math.max(1, ftpW)) * (HR_MAX - HR_REST) * 0.8, HR_MAX);
      this.heartRate += (goal - this.heartRate) * (1 - 0.99 ** (60 * dt));
      out.heartRate = Math.round(this.heartRate);
    }
    return out;
  }
}
