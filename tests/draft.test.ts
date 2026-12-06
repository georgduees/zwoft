import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, RidePhysics } from '../src/physics/ride';
import { DRAFT_MAX, draftFactor, draftFor } from '../src/physics/draft';

describe('slipstream', () => {
  it('is strongest right behind a wheel and gone beyond 15 m or behind you', () => {
    expect(draftFor(0.3)).toBe(DRAFT_MAX);
    expect(draftFor(3)).toBeGreaterThan(0.15);
    expect(draftFor(10)).toBeLessThan(0.08);
    expect(draftFor(16)).toBe(0);
    expect(draftFor(-2)).toBe(0);
    expect(draftFactor([20, -1])).toBe(0);
  });

  it('a bunch shelters a bit more than one wheel, capped', () => {
    expect(draftFactor([1, 3, 5])).toBeGreaterThan(draftFor(1));
    expect(draftFactor(new Array(20).fill(1))).toBeLessThanOrEqual(0.36);
  });

  it('makes you faster at the same power on the flat', () => {
    const solo = new RidePhysics();
    const sheltered = new RidePhysics();
    for (let i = 0; i < 600; i++) {
      solo.step(200, 0, 0.1, DEFAULT_PROFILE);
      sheltered.step(200, 0, 0.1, DEFAULT_PROFILE, draftFor(1));
    }
    const kmh = (p: RidePhysics) => p.speedMps * 3.6;
    expect(kmh(sheltered) - kmh(solo)).toBeGreaterThan(2.5);
  });
});

describe('slipstream by lane', () => {
  it('counts fully on your lane, half from the next, nothing two lanes over', () => {
    const one = draftFactor([2]);
    expect(draftFactor([2], [1])).toBe(one);
    expect(draftFactor([2], [0.5])).toBeCloseTo(one / 2, 10);
    expect(draftFactor([2], [0])).toBe(0);
  });
});
