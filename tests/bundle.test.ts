import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs build script
import { bundle, pack, shake, stripComments, unshaken } from '../scripts/bundle-carts.mjs';

// The export drops functions a cart never calls; dropping one it does call
// would only fail at run time in PICO-8, so: nothing dropped is called.
const carts = fs.readdirSync(new URL('../cart/', import.meta.url)).filter((f) => f.endsWith('.p8'));
const defs = (lua: string) => [...lua.matchAll(/^(?:local )?function ([A-Za-z_][\w.:]*)\(/gm)].map((m) => m[1]!);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('cart bundles', () => {
  it.each(carts)('%s calls nothing it dropped', (cart) => {
    const out: string = bundle(cart);
    const kept = new Set(defs(out));
    const dropped = defs(unshaken(cart)).filter((d) => !kept.has(d));
    expect(out.length).toBeGreaterThan(1000);
    expect(dropped.length).toBeGreaterThan(0);
    for (const d of dropped) expect(out).not.toMatch(new RegExp(`\\b${esc(d)}\\s*\\(`));
  });

  it('drops local functions, and field functions only used under another table', () => {
    const lua = stripComments(`
local function used() return 1 end
local function unused() return 2 end
function ui.on(e) end
function br.on() return 1 end
function M.tab() end
Z={tab=1}
function _init() print(used()..br.on()..Z.tab) end`);
    const out: string = shake(lua);
    expect(out).toContain('local function used');
    expect(out).toContain('function br.on');
    expect(out).not.toContain('unused');
    expect(out).not.toContain('ui.on');
    expect(out).not.toContain('M.tab');
  });

  it('packs number calls and literal assignments, nothing else', () => {
    expect(pack('rectfill(0,1,2,3,8)')).toBe('rectfill(unpack(split"0,1,2,3,8"))');
    expect(pack('line(0,1,2,c)')).toBe('line(0,1,2,c)');
    expect(pack('print("f(1,2,3,4)")')).toBe('print("f(1,2,3,4)")');
    expect(pack(' a=1 b="x" c={}\n d=-2')).toBe(' a,b,c,d=1,"x",{},-2');
    expect(pack('a=1 b=a')).toBe('a=1 b=a');
    expect(pack('s=1 s.a=2')).toBe('s=1 s.a=2');
    expect(pack('local a=1 b=2')).toBe('local a=1 b=2');
    expect(pack('a="1 b=2" c=3')).toBe('a,c="1 b=2",3');
  });
});
