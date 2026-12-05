// Training metrics of a recorded ride (one sample per second):
// Normalized Power (30 s rolling average, 4th-power mean), Intensity
// Factor, Training Stress Score, best efforts, time in zones.

import { summarize, type Ride, type RideSummary } from '../record/ride';
import { zoneOf } from './share-image';

export const BEST_EFFORTS_S = [5, 60, 300, 1200] as const;

export interface RideStats extends RideSummary {
  ftpW: number;
  normalizedPowerW: number;
  intensityFactor: number;
  tss: number;
  variabilityIndex: number;
  wattsPerKg: number;
  avgCadence: number;
  maxHeartRate: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  /** best average power per duration in seconds (missing when the ride is shorter) */
  bestEfforts: { seconds: number; watts: number }[];
  /** seconds per power zone 1..6 */
  zoneSeconds: number[];
}

/** Highest average over any window of `n` samples, 0 if too short. */
export function bestAverage(values: number[], n: number): number {
  if (values.length < n || n <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i] as number;
  let best = sum;
  for (let i = n; i < values.length; i++) {
    sum += (values[i] as number) - (values[i - n] as number);
    if (sum > best) best = sum;
  }
  return best / n;
}

export function normalizedPower(watts: number[]): number {
  if (watts.length < 30) return watts.length ? watts.reduce((a, b) => a + b, 0) / watts.length : 0;
  let sum = 0;
  for (let i = 0; i < 30; i++) sum += watts[i] as number;
  let fourth = (sum / 30) ** 4;
  let n = 1;
  for (let i = 30; i < watts.length; i++) {
    sum += (watts[i] as number) - (watts[i - 30] as number);
    fourth += (sum / 30) ** 4;
    n++;
  }
  return (fourth / n) ** 0.25;
}

export function rideStats(ride: Ride, ftpW = ride.profile.ftpW || 250): RideStats {
  const sum = summarize(ride);
  const s = ride.samples;
  const watts = s.map((x) => x.powerW);
  const np = normalizedPower(watts);
  const intensity = ftpW ? np / ftpW : 0;
  const zoneSeconds = [0, 0, 0, 0, 0, 0];
  for (const w of watts) zoneSeconds[zoneOf(w / ftpW)]! += 1;
  const cad = s.filter((x) => x.cadenceRpm > 0);
  return {
    ...sum,
    ftpW,
    normalizedPowerW: np,
    intensityFactor: intensity,
    tss: (sum.durationS * np * intensity) / (ftpW * 3600) * 100,
    variabilityIndex: sum.avgPowerW ? np / sum.avgPowerW : 0,
    wattsPerKg: ride.profile.riderKg ? sum.avgPowerW / ride.profile.riderKg : 0,
    avgCadence: cad.length ? cad.reduce((a, x) => a + x.cadenceRpm, 0) / cad.length : 0,
    maxHeartRate: s.reduce((m, x) => Math.max(m, x.heartRate), 0),
    avgSpeedKmh: sum.durationS ? (sum.distanceM / sum.durationS) * 3.6 : 0,
    maxSpeedKmh: s.reduce((m, x) => Math.max(m, x.speedKmh), 0),
    bestEfforts: BEST_EFFORTS_S.filter((n) => watts.length >= n).map((n) => ({ seconds: n, watts: bestAverage(watts, n) })),
    zoneSeconds,
  };
}
