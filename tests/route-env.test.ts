import { describe, expect, it } from 'vitest';
import { RidePhysics, DEFAULT_PROFILE } from '../src/physics/ride';
import { ROUTE_ENV, routeEnv, windAt } from '../src/physics/route-env';

describe('route environment', () => {
  it('one entry per cart route, gravel the roughest', () => {
    expect(ROUTE_ENV).toHaveLength(7);
    expect(routeEnv(7).crr).toBeGreaterThan(routeEnv(1).crr);
    expect(routeEnv(0)).toMatchObject({ crr: 0.004, windMps: 0 });
  });

  it('the wind turns between head and tail along the road, within its strength', () => {
    const w = Array.from({ length: 50 }, (_, i) => windAt(2, i * 100));
    expect(Math.max(...w)).toBeGreaterThan(3);
    expect(Math.min(...w)).toBeLessThan(-3);
    expect(w.every((v) => Math.abs(v) <= 4)).toBe(true);
    expect(windAt(0, 1234)).toBe(0);
  });

  it('a headwind and gravel slow the rider at the same watts', () => {
    const speed = (crr: number, wind: number) => {
      const p = new RidePhysics();
      for (let i = 0; i < 6000; i++) p.step(200, 0, 1 / 60, DEFAULT_PROFILE, 0, crr, wind);
      return p.speedMps * 3.6;
    };
    const calm = speed(0.004, 0);
    expect(speed(0.004, 4)).toBeLessThan(calm - 3);
    expect(speed(0.004, -4)).toBeGreaterThan(calm + 3);
    expect(speed(0.007, 0)).toBeLessThan(calm - 1);
  });
});
