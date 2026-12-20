import { describe, expect, it } from 'vitest';
import { Effort, HR_MAX_DEFAULT, HR_MAX_FLOOR, hrMaxOf, rpeOf } from '../src/record/effort';

describe('calculated effort (RPE)', () => {
  it('rates easy riding low and threshold high, by power alone without heart rate', () => {
    expect(rpeOf(0.5, 0, 100)).toBeLessThan(3.5);
    expect(rpeOf(1, 0, 100)).toBeGreaterThan(7);
    expect(rpeOf(1.3, 0, 100)).toBe(10);
  });

  it('weighs heart rate in, and an emptied W\' pushes towards 10', () => {
    expect(rpeOf(0.5, 0.9, 100)).toBeGreaterThan(rpeOf(0.5, 0, 100));
    expect(rpeOf(0.8, 0.8, 0)).toBeGreaterThan(rpeOf(0.8, 0.8, 100));
    expect(rpeOf(0, 0, 100)).toBe(1);
  });

  it('smooths, sums the load and learns the heart rate peak from 10 s means', () => {
    const e = new Effort(180);
    for (let i = 0; i < 600; i++) e.add(250, 250, i === 100 ? 240 : 160, 100);
    expect(e.rpe).toBeGreaterThan(7);
    expect(e.load).toBeGreaterThan(60);
    expect(e.hrPeak).toBe(160); // the 240 spike is noise
  });

  it('uses the learned max, but not one from an easy ride', () => {
    expect(hrMaxOf(0)).toBe(HR_MAX_DEFAULT);
    expect(hrMaxOf(150)).toBe(HR_MAX_FLOOR);
    expect(hrMaxOf(196)).toBe(196);
  });
});
