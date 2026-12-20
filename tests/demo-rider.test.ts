import { describe, expect, it } from 'vitest';
import { DemoRider, type DemoInput } from '../src/host/demo-rider';

const none = { power: false, cadence: false, heartRate: false };
const input = (over: Partial<DemoInput> = {}): DemoInput => ({ speedKmh: 30, gear: 17, targetW: 0, ftpW: 250, has: none, ...over });
const zero = { powerW: 0, cadenceRpm: 0, heartRate: 0, speedKmh: 0 };
const ride = (d: DemoRider, seconds: number, over: Partial<DemoInput> = {}) => {
  let out = zero;
  for (let i = 0; i < seconds * 60; i++) out = d.step(zero, input(over), 1 / 60);
  return out;
};

describe('demo rider', () => {
  it('cadence from speed and gear', () => {
    expect(DemoRider.cadence(30, 17)).toBeGreaterThan(70);
    expect(DemoRider.cadence(30, 24)).toBeLessThan(DemoRider.cadence(30, 17));
    expect(DemoRider.cadence(0, 12)).toBe(0);
  });

  it('follows a workout target', () => {
    const d = new DemoRider(() => 0.5);
    d.reset(250);
    expect(ride(d, 10, { targetW: 200 }).powerW).toBe(200);
  });

  it('pushes harder in a bigger gear at the same speed', () => {
    const small = new DemoRider(() => 0.5);
    const big = new DemoRider(() => 0.5);
    small.reset(250);
    big.reset(250);
    expect(ride(big, 20, { gear: 24 }).powerW).toBeGreaterThan(ride(small, 20, { gear: 8 }).powerW);
  });

  it('heart rate rises with the power; sensors are kept', () => {
    const d = new DemoRider(() => 0.5);
    d.reset(250);
    expect(ride(d, 120, { targetW: 250 }).heartRate).toBeGreaterThan(150);
    const live = { powerW: 180, cadenceRpm: 92, heartRate: 140, speedKmh: 30 };
    expect(d.step(live, input({ has: { power: true, cadence: true, heartRate: true } }), 1 / 60)).toEqual(live);
  });

  it('a trainer without cadence (0 while pushing) gets it from the gear', () => {
    const d = new DemoRider();
    const out = d.step({ powerW: 200, cadenceRpm: 0, heartRate: 0, speedKmh: 0 }, input({ has: { power: true, cadence: true, heartRate: false } }), 1 / 60);
    expect(out.cadenceRpm).toBe(Math.round(DemoRider.cadence(30, 17)));
  });
});
