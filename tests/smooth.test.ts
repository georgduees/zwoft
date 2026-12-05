import { describe, it, expect } from 'vitest';
import { createSmoother } from '../src/physics/smooth';

describe('createSmoother', () => {
  it('averages over the window and drops old samples', () => {
    const s = createSmoother(3);
    expect(s.push(0)).toBe(0);
    expect(s.push(30)).toBe(15);
    expect(s.push(60)).toBe(30);
    expect(s.push(90)).toBe(60);
  });
});
