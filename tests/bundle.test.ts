import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs build script
import { bundle, inline, pack, shake, stripComments, unshaken } from '../scripts/bundle-carts.mjs';
import { count } from '../scripts/tokens.mjs';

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
local gone={
 {"}",1},
 {2}}
local kept={
 {3}}
function _init() print(kept[1]) print(used()..br.on()..Z.tab) end`);
    const out: string = shake(lua);
    expect(out).toContain('local function used');
    expect(out).toContain('function br.on');
    expect(out).toContain('local kept={\n {3}}');
    expect(out).not.toMatch(/gone|"\}"/);
    expect(out).not.toContain('unused');
    expect(out).not.toContain('ui.on');
    expect(out).not.toContain('M.tab');
  });

  it('writes constants out as numbers, not in strings, fields or once assigned again', () => {
    expect(inline('RED=8 ACC=9\nK={wm=60,mi=.6}\nprint("RED"..K.wm.."M",x.RED,ACC,d*K.mi) c="A"..RED'))
      .toBe('print("RED"..60 .."M",x.RED,9,d*.6) c="A"..8');
    for (const lua of ['RED=8\nRED=9 print(RED)', 'N=1\nN+=1', 'N=1\na,N=2,3', 'K={a=1}\nK.a=2', 'K={a=1}\nf(K)', 'local n=1\nprint(n)']) {
      expect(inline(lua)).toBe(lua);
    }
  });

  it.each(carts)('%s keeps no constant without its value', (cart) => {
    const used = (bundle(cart) as string).replace(/"(?:\\.|[^"\\])*"/g, '""');
    expect(used).not.toMatch(/\b(BG|CARD|DARK|GRASS|HILL|SEL|SUB2|TXT|RED|ACC|YEL|GRN|BLU|SUB|ONACC|SKIN|ZK)\b/);
  });

  it('counts tokens as PICO-8 does: a minus is part of a number only without a value before it', () => {
    const n = { 'a-5': 3, 'a=-5': 3, 'f(1,-5)': 4, ')-5': 2, 'a[1]-5': 5, 'return -5': 2, 'x=a and -5': 5, 'x=-.5': 3 };
    for (const [lua, tokens] of Object.entries(n)) expect(count(lua), lua).toBe(tokens);
  });

  it('packs number calls and literal assignments, nothing else', () => {
    expect(pack('rectfill(0,1,2,3,8)')).toBe('rectfill(unpack(split"0,1,2,3,8"))');
    expect(pack('line(0,1,2,3)')).toBe('line(0,1,2,3)'); // saves nothing
    expect(pack('a={1,2,3} b={}')).toBe('a,b=split"1,2,3",{}');
    expect(pack('a={1,2} b="{1,2,3}"')).toBe('a={1,2} b="{1,2,3}"');
    expect(pack('line(0,1,2,c)')).toBe('line(0,1,2,c)');
    expect(pack('print("f(1,2,3,4)")')).toBe('print("f(1,2,3,4)")');
    expect(pack(' a=1 b="x" c={}\n d=-2')).toBe(' a,b,c,d=1,"x",{},-2');
    expect(pack('a=1 b=a')).toBe('a=1 b=a');
    expect(pack('s=1 s.a=2')).toBe('s=1 s.a=2');
    expect(pack('local a=1 b=2')).toBe('local a=1 b=2');
    expect(pack('a="1 b=2" c=3')).toBe('a,c="1 b=2",3');
  });
});
