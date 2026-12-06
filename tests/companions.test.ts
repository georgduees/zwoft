import { describe, expect, it } from 'vitest';
import { C2H, CartId, GPIO_SIZE, H2C, HostFlag, PIN, RIDER_BYTES, Scene } from '../src/bridge/layout';
import { readS16, writeU16 } from '../src/bridge/live';
import { Mailbox, decodeText, type Message } from '../src/bridge/mailbox';
import { COMPANION_ID0, Companions } from '../src/host/companions';
import { Host } from '../src/host/host';
import { DEFAULT_PROFILE } from '../src/physics/ride';

const slots = (gpio: number[]) => Array.from({ length: 6 }, (_, i) => {
  const at = PIN.RIDERS + i * RIDER_BYTES;
  return { id: gpio[at]!, rel: readS16(gpio, at + 2) / 10, cad: gpio[at + 5]! };
}).filter((s) => s.id);

describe('companions', () => {
  it('ride their share of your FTP: the strongest pulls away, the weakest drops back', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const c = new Companions(gpio, new Mailbox(gpio, PIN.H2C, PIN.C2H));
    c.start();
    expect(slots(gpio)).toEqual([]);
    for (let i = 0; i < 600; i++) c.tick(0.1, Scene.RIDING, 0, DEFAULT_PROFILE); // 60 s, you stand still
    const s = slots(gpio);
    expect(s.map((x) => x.id).sort()).toEqual([COMPANION_ID0, COMPANION_ID0 + 1, COMPANION_ID0 + 2]);
    const rel = (id: number) => s.find((x) => x.id === id)!.rel;
    expect(rel(COMPANION_ID0 + 2)).toBeGreaterThan(rel(COMPANION_ID0 + 1));
    expect(rel(COMPANION_ID0 + 1)).toBeGreaterThan(rel(COMPANION_ID0));
    expect(rel(COMPANION_ID0)).toBeGreaterThan(400); // ~28 km/h at 68 % of 250 W
    expect(s[0]!.cad).toBeGreaterThan(40);
  });

  it('wait while you pause and give you a slipstream right behind them', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const c = new Companions(gpio, new Mailbox(gpio, PIN.H2C, PIN.C2H));
    c.start();
    c.tick(0.1, Scene.RIDING, 0, DEFAULT_PROFILE);
    const before = slots(gpio).map((x) => x.rel);
    for (let i = 0; i < 100; i++) c.tick(0.1, Scene.PAUSED, 0, DEFAULT_PROFILE);
    expect(slots(gpio).map((x) => x.rel)).toEqual(before);
    expect(c.draft).toBe(0);
    c.tick(0.1, Scene.RIDING, 0, DEFAULT_PROFILE);
    expect(c.draft).toBeGreaterThan(0.1); // MOSS is 6 m ahead
  });
});

describe('companions on the host', () => {
  it('join a solo ride once it rolls, with their names, and set the draft flag', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let now = 0;
    const host = new Host(gpio, undefined, { now: () => now });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const got: Message[] = [];
    const frames = (n: number) => { for (let i = 0; i < n; i++) { now += 16; got.push(...cart.poll()); host.tick(now); } };
    cart.send(C2H.HELLO, [CartId.RIDE]);
    frames(5);
    expect(host.companions.active).toBe(false);
    gpio[PIN.SCENE] = Scene.RIDING;
    writeU16(gpio, PIN.RIDER_POWER, 200);
    frames(120); // they wait 1.5 s for a possible CRIT start
    expect(host.companions.active).toBe(true);
    const names = got.filter((m) => m.type === H2C.RIDER).map((m) => decodeText(m.payload.slice(2)).toUpperCase());
    expect(names).toEqual(['MOSS', 'PIXIE', 'TURBO']);
    expect(slots(gpio)).toHaveLength(3);
    expect(gpio[PIN.FLAGS]! & HostFlag.DRAFT).toBe(HostFlag.DRAFT);
    // back in the menu they are gone
    cart.send(C2H.HELLO, [CartId.MENU]);
    frames(5);
    expect(host.companions.active).toBe(false);
  });

  it('stay home when switched off', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let now = 0;
    const host = new Host(gpio, undefined, { now: () => now, companions: false });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    cart.send(C2H.HELLO, [CartId.RIDE]);
    gpio[PIN.SCENE] = Scene.RIDING;
    for (let i = 0; i < 30; i++) { now += 16; cart.poll(); host.tick(now); }
    expect(host.companions.active).toBe(false);
  });

  it('stay home when the rider switched COMPANIONS off', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let now = 0;
    const host = new Host(gpio, undefined, { now: () => now });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const frames = (n: number) => { for (let i = 0; i < n; i++) { now += 16; cart.poll(); host.tick(now); } };
    cart.send(C2H.HELLO, [CartId.RIDE]);
    frames(5);
    cart.send(C2H.PROFILE, [75, 78, 8, 50, 50, 2, 0]);
    frames(5);
    gpio[PIN.SCENE] = Scene.RIDING;
    frames(30);
    expect(host.companions.active).toBe(false);
    expect(slots(gpio)).toEqual([]);
  });
});
