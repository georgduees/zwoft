import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE } from '../src/physics/ride';
import type { Ride } from '../src/record/ride';
import { bestAverage, normalizedPower, rideStats } from '../src/share/stats';

const ride = (watts: number[]): Ride => ({
  id: 'r', startedAt: 0, status: 'done', profile: { ...DEFAULT_PROFILE, ftpW: 250, riderKg: 75 },
  samples: watts.map((w, i) => ({ t: i * 1000, powerW: w, cadenceRpm: 90, heartRate: 140, speedKmh: 36, distanceM: i * 10, altitudeM: 0, gear: 12 })),
});

describe('ride stats', () => {
  it('finds best averages', () => {
    expect(bestAverage([1, 5, 5, 1], 2)).toBe(5);
    expect(bestAverage([1, 2], 3)).toBe(0);
  });

  it('normalized power equals average power for a steady ride and exceeds it for intervals', () => {
    expect(normalizedPower(new Array(600).fill(200))).toBeCloseTo(200);
    const intervals = Array.from({ length: 1200 }, (_, i) => (Math.floor(i / 60) % 2 ? 350 : 100));
    expect(normalizedPower(intervals)).toBeGreaterThan(260); // average is 225
  });

  it('one hour at FTP is IF 1.0 and TSS 100', () => {
    const s = rideStats(ride(new Array(3600).fill(250)));
    expect(s.intensityFactor).toBeCloseTo(1, 3);
    expect(s.tss).toBeCloseTo(100, 1);
    expect(s.variabilityIndex).toBeCloseTo(1, 3);
    expect(s.wattsPerKg).toBeCloseTo(3.33, 2);
    expect(s.zoneSeconds[3]).toBe(3600); // 100 % FTP = zone 4
    expect(s.bestEfforts.map((b) => b.seconds)).toEqual([5, 60, 300, 1200]);
    expect(s.avgSpeedKmh).toBeCloseTo(36, 0);
  });

  it('skips best efforts longer than the ride', () => {
    expect(rideStats(ride(new Array(90).fill(300))).bestEfforts.map((b) => b.seconds)).toEqual([5, 60]);
  });
});
