import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CRIT_TRACKS, TRACKS, gradeAt, trackOf } from '../server/tracks.mjs';

describe('tracks', () => {
  it('match the cart\'s routes (cart/zwoft/common.lua)', () => {
    const lua = fs.readFileSync(new URL('../cart/zwoft/common.lua', import.meta.url), 'utf8');
    const data = lua.match(/local routes,rd=\{\},split"([^"]+)"/)![1]!.split(',');
    const cart = [];
    for (let i = 0; i < data.length; i += 6) {
      const [name, km, a, f, c, side] = data.slice(i, i + 6);
      // roadside: one letter per 10 m (a tree .. i fence), seven of them
      expect(side).toMatch(/^[abcghi]{7}$/);
      cart.push({ name, km: +km!, a: +a!, f: +f!, crit: c === '1' });
    }
    // c=1: a crit track, ridden in the race cart
    expect(cart).toEqual(TRACKS.map(({ name, km, a, f, crit }) => ({ name, km, a, f, crit: !!crit })));
  });

  it('know the crit tracks and their grade', () => {
    expect(CRIT_TRACKS).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    // the cart draws the item boxes at 1/8, 3/8, 5/8 and 7/8 of every lap
    for (const n of CRIT_TRACKS) expect(trackOf(n)!.crit!.boxesM).toEqual([1, 3, 5, 7].map((k) => Math.round(trackOf(n)!.km * 125 * k)));
    expect(trackOf(4)!.crit!.laps).toBe(2);
    expect(Math.max(...Array.from({ length: 160 }, (_, i) => gradeAt(trackOf(4)!, i * 10)))).toBeCloseTo(6.5, 0);
  });
});
