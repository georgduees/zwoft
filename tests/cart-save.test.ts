import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// The carts share one cartdata block of 64 numbers. A setting owns its
// slot and the slot 40 + its slot (the "set" flag, cart/ui/core.lua);
// everything the carts store with dget/dset directly must stay off both.
const read = (p: string) => fs.readFileSync(new URL(`../cart/${p}`, import.meta.url), 'utf8');
const sources = ['zwoft/common.lua', 'zwoft/menu.lua', 'zwoft/engine.lua', 'zwoft/ride.lua', 'zwoft/race.lua', 'zwoft/summary.lua', 'ui/pages.lua'].map((p) => [p, read(p)] as const);

// defs as tables ({"theme","THEME",7,...}) and as the data string in
// common.lua ("ftp,FTP,2,...;kg,...")
const settings = sources.flatMap(([, lua]) => [
  ...[...lua.matchAll(/\{"(\w+)","[^"]+",(\d+),/g)].map((m) => ({ key: m[1]!, slot: +m[2]! })),
  ...[...lua.matchAll(/for l in all\(split\("([^"]+)",";"\)\)/g)].flatMap((m) => m[1]!.split(';').map((d) => d.split(',')).map((f) => ({ key: f[0]!, slot: +f[2]! }))),
]);
// literal slots and the ranges summary.lua shifts (history: 22..39)
const direct = sources.flatMap(([p, lua]) => [...lua.matchAll(/d(?:get|set)\((\d+)[,)]/g)].map((m) => ({ p, slot: +m[1]! })));

describe('cart save slots', () => {
  it('give every setting its own slot', () => {
    expect(settings.map((s) => s.key)).toEqual(expect.arrayContaining(['ftp', 'light', 'theme']));
    const slots = settings.map((s) => s.slot);
    expect(new Set(slots).size).toBe(slots.length);
    expect(Math.max(...slots)).toBeLessThan(24);
  });

  it('keep stored values off the settings and their flags', () => {
    const taken = new Set(settings.flatMap((s) => [s.slot, 40 + s.slot]));
    expect(direct.length).toBeGreaterThan(5);
    expect(direct.filter((d) => taken.has(d.slot))).toEqual([]);
    // ride history: three numbers for each of the last six rides
    for (let i = 22; i < 40; i++) expect(taken.has(i)).toBe(false);
  });
});
