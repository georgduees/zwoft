import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CRIT_TRACKS, TRACKS, gradeAt, trackOf } from '../server/tracks.mjs';

describe('tracks', () => {
  it('match the cart\'s routes (cart/zwoft/common.lua)', () => {
    const lua = fs.readFileSync(new URL('../cart/zwoft/common.lua', import.meta.url), 'utf8');
    const block = lua.slice(lua.indexOf('local routes={'), lua.indexOf('}}', lua.indexOf('local routes={')) + 2);
    const cart = [...block.matchAll(/\{n="([^"]+)",k=([\d.]+),a=([\d.]+),f=([\d.]+)(,c=1)?/g)].map((m) => ({ name: m[1], km: +m[2]!, a: +m[3]!, f: +m[4]!, crit: !!m[5] }));
    // c=1: a crit track, ridden in the race cart
    expect(cart).toEqual(TRACKS.map(({ name, km, a, f, crit }) => ({ name, km, a, f, crit: !!crit })));
  });

  it('know the crit tracks and their grade', () => {
    expect(CRIT_TRACKS).toEqual([4]);
    expect(trackOf(4)!.crit!.laps).toBe(3);
    expect(Math.max(...Array.from({ length: 160 }, (_, i) => gradeAt(trackOf(4)!, i * 10)))).toBeCloseTo(6.5, 0);
  });
});
