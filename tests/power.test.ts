import { describe, expect, it } from 'vitest';
import {
  airDensityKgM3, estimateRequiredPowerW, integrateSpeedMps,
} from '../src/physics/power';

describe('required road power estimate', () => {
  it('increases with climbing grade at the same speed', () => {
    const flat = estimateRequiredPowerW({ speedKmh: 15, gradePct: 0, riderKg: 77 });
    const climb = estimateRequiredPowerW({ speedKmh: 15, gradePct: 5, riderKg: 77 });

    expect(flat).toBeCloseTo(32.4, 1);
    expect(climb).toBeCloseTo(210.3, 1);
    expect(climb).toBeGreaterThan(flat);
  });

  it('reports no pedaling demand when gravity exceeds road and air resistance', () => {
    expect(estimateRequiredPowerW({ speedKmh: 40, gradePct: -10, riderKg: 77 })).toBe(0);
  });

  it('uses headwind, altitude and temperature in aerodynamic load', () => {
    const calm = estimateRequiredPowerW({ speedKmh: 30, gradePct: 0, riderKg: 77 });
    const headwind = estimateRequiredPowerW({
      speedKmh: 30, gradePct: 0, riderKg: 77, windMps: 5,
    });
    const tailwind = estimateRequiredPowerW({
      speedKmh: 30, gradePct: 0, riderKg: 77, windMps: -5,
    });

    expect(airDensityKgM3(0, 15)).toBeCloseTo(1.225, 2);
    expect(airDensityKgM3(2000, 15)).toBeLessThan(airDensityKgM3(0, 15));
    expect(airDensityKgM3(0, 30)).toBeLessThan(airDensityKgM3(0, 15));
    expect(headwind).toBeGreaterThan(calm);
    expect(tailwind).toBeLessThan(calm);
  });

  it('includes rotating mass only in acceleration inertia', () => {
    const inputs = {
      speedMps: 10, powerW: 400, gradePct: 0, riderKg: 77, dtS: 1,
    };

    expect(integrateSpeedMps({ ...inputs, rotatingMassKg: 1.5 }))
      .toBeGreaterThan(integrateSpeedMps({ ...inputs, rotatingMassKg: 5 }));
  });

  it('rejects invalid measurements', () => {
    expect(() => estimateRequiredPowerW({ speedKmh: NaN, gradePct: 2, riderKg: 77 }))
      .toThrow('Speed must be finite and non-negative.');
  });
});
