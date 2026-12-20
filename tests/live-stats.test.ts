import { describe, expect, it } from 'vitest';
import { LiveStats, W_PRIME_J, zoneOf } from '../src/record/live-stats';

const ride = (watts: number[], ftp = 200) => {
  const s = new LiveStats();
  for (const w of watts) s.add(w, ftp);
  return s;
};

describe('live stats', () => {
  it('zones as the cart counts them', () => {
    expect([100, 109, 110, 200, 241, 242, 500].map((w) => zoneOf(w, 200))).toEqual([0, 0, 1, 3, 4, 5, 5]);
  });

  it('average, max, energy and NP of a steady ride', () => {
    const s = ride(Array(120).fill(200));
    expect(s.avgW).toBe(200);
    expect(s.maxW).toBe(200);
    expect(s.energyJ).toBe(24000);
    expect(s.npW).toBeCloseTo(200);
    expect(s.bestMinuteW).toBe(200);
  });

  it('NP above the average when the power varies', () => {
    const s = ride(Array.from({ length: 600 }, (_, i) => (Math.floor(i / 60) % 2 ? 300 : 100)));
    expect(s.avgW).toBe(200);
    expect(s.npW).toBeGreaterThan(220);
  });

  it('the best minute of a ramp', () => {
    const s = ride(Array.from({ length: 300 }, (_, i) => 100 + Math.floor(i / 60) * 20));
    expect(s.bestMinuteW).toBe(180);
  });

  it("W'bal drains above FTP and recovers below", () => {
    const s = ride(Array(60).fill(300), 200);
    expect(s.wbalJ).toBe(W_PRIME_J - 6000);
    for (let i = 0; i < 600; i++) s.add(100, 200);
    expect(s.wbalPct).toBeGreaterThan(95);
  });

  it('a chart of 64 means per series', () => {
    const s = new LiveStats();
    for (let i = 0; i < 128; i++) s.add(i < 64 ? 100 : 400, 200, 0, 120);
    const c = s.chart();
    expect(c).toHaveLength(128);
    expect(c.slice(0, 2)).toEqual([25, 25]);
    expect(c[63]).toBe(100);
    expect(c[64]).toBe(120);
    expect(new LiveStats().chart().every((v) => v === 0)).toBe(true);
  });

  it('a payload of 22 bytes with zone shares, RPE and load', () => {
    const s = ride([...Array(50).fill(100), ...Array(50).fill(300)], 200);
    const p = s.payload();
    expect(p).toHaveLength(22);
    expect(p[0]! + p[1]! * 256).toBe(200);
    expect(p.slice(13, 19)).toEqual([50, 0, 0, 0, 0, 50]);
    expect(p[19]).toBeGreaterThanOrEqual(1);
    expect(p[20]! + p[21]! * 256).toBe(Math.round(s.effort.load));
  });
});
