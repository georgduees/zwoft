// A recorded ride: one sample per second while riding (pauses leave a gap).

import type { RiderProfile } from '../physics/ride';

export type RideStatus = 'recording' | 'done' | 'recovered';

export interface Sample {
  /** wall clock, ms since epoch */
  t: number;
  powerW: number;
  cadenceRpm: number;
  heartRate: number;
  speedKmh: number;
  /** total distance, m */
  distanceM: number;
  /** altitude above the start, m */
  altitudeM: number;
  gear: number;
}

export interface Ride {
  id: string;
  startedAt: number;
  status: RideStatus;
  profile: RiderProfile;
  /** route or workout name */
  title?: string;
  /** Strava activity id after an upload */
  strava?: number;
  samples: Sample[];
  /** lap starts as sample indices (a CRIT marks the start, every lap and the finish); none = one lap */
  laps?: number[];
}

export interface RideSummary {
  durationS: number;
  distanceM: number;
  avgPowerW: number;
  maxPowerW: number;
  avgHeartRate: number;
  maxHeartRate: number;
  /** mean cadence while pedalling (zeros left out, as head units do) */
  avgCadence: number;
  maxCadence: number;
  energyKj: number;
  elevationGainM: number;
}

export function summarize(ride: Ride): RideSummary {
  return summarizeSamples(ride.samples);
}

/** The ride's laps as slices of samples: before the first mark, between marks, after the last. */
export function lapSlices(ride: Ride): Sample[][] {
  const n = ride.samples.length;
  const cuts = [...new Set([0, ...(ride.laps ?? []).filter((i) => i > 0 && i < n), n])].sort((a, b) => a - b);
  const laps: Sample[][] = [];
  for (let i = 1; i < cuts.length; i++) laps.push(ride.samples.slice(cuts[i - 1], cuts[i]));
  return laps.length ? laps : [[]];
}

/** Summary of samples; `startM`: the distance where they start (a later lap). */
export function summarizeSamples(s: Sample[], startM = 0): RideSummary {
  const last = s.at(-1);
  let gain = 0;
  let hrSum = 0;
  let hrN = 0;
  for (let i = 1; i < s.length; i++) {
    const up = (s[i]?.altitudeM ?? 0) - (s[i - 1]?.altitudeM ?? 0);
    if (up > 0) gain += up;
  }
  let cadSum = 0;
  let cadN = 0;
  for (const x of s) {
    if (x.heartRate > 0) { hrSum += x.heartRate; hrN++; }
    if (x.cadenceRpm > 0) { cadSum += x.cadenceRpm; cadN++; }
  }
  const energyJ = s.reduce((sum, x) => sum + x.powerW, 0); // one sample per second
  return {
    durationS: s.length,
    distanceM: Math.max(0, (last?.distanceM ?? startM) - startM),
    avgPowerW: s.length ? energyJ / s.length : 0,
    maxPowerW: s.reduce((m, x) => Math.max(m, x.powerW), 0),
    avgHeartRate: hrN ? hrSum / hrN : 0,
    maxHeartRate: s.reduce((m, x) => Math.max(m, x.heartRate), 0),
    avgCadence: cadN ? cadSum / cadN : 0,
    maxCadence: s.reduce((m, x) => Math.max(m, x.cadenceRpm), 0),
    energyKj: energyJ / 1000,
    elevationGainM: gain,
  };
}
