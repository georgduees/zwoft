import { describe, expect, it } from 'vitest';
import { Phase } from '../server/crit.mjs';
import { C2H, CartId, CritAction, GPIO_SIZE, H2C, PIN, Scene } from '../src/bridge/layout';
import { writeU16 } from '../src/bridge/live';
import { Mailbox, type Message } from '../src/bridge/mailbox';
import { ENERGY, Energy, Food } from '../src/host/energy';
import { Host } from '../src/host/host';

describe('ENERGY', () => {
  it('drains above FTP, refills below, cracks when empty and recovers', () => {
    const e = new Energy();
    // 1.3 x FTP drains 75 J/s: 18 kJ in 240 s
    for (let s = 0; s < 200; s++) e.step(1.3, 1);
    expect(e.pct).toBe(17);
    expect(e.cracked).toBe(false);
    for (let s = 0; s < 30; s++) e.step(1.3, 1);
    expect(e.cracked).toBe(true);
    expect(e.cap(400, 250)).toBe(250 * ENERGY.crackedFtp);
    // easy riding refills, cracked until 40 % is back
    let t = 0;
    while (e.cracked && t < 600) { e.step(0.5, 1); t++; }
    expect(e.pct).toBeGreaterThanOrEqual(40);
    expect(t).toBeGreaterThan(30);
    expect(e.cap(400, 250)).toBe(400);
  });

  it('outside the race only refills', () => {
    const e = new Energy();
    e.w = 9000;
    e.step(2, 10, false);
    expect(e.w).toBe(9000);
    e.step(0.5, 10, false);
    expect(e.w).toBeGreaterThan(9000);
  });

  it('a bottle is quick and small, a bar slow and big; two of each', () => {
    const bottle = new Energy();
    bottle.w = 5000;
    expect(bottle.take(Food.BOTTLE)).toBe(true);
    bottle.step(1, ENERGY.bottle.s);
    expect(bottle.w).toBeCloseTo(5000 + ENERGY.bottle.j, 0);
    const bar = new Energy();
    bar.w = 5000;
    bar.take(Food.BAR);
    bar.step(1, 3);
    expect(bar.w - 5000).toBeLessThan(ENERGY.bottle.j);
    expect(bar.eating).toBe(true);
    bar.step(1, ENERGY.bar.s);
    expect(bar.w).toBeCloseTo(5000 + ENERGY.bar.j, 0);
    expect(bar.take(Food.BAR)).toBe(true);
    expect(bar.take(Food.BAR)).toBe(false);
    expect(bar.payload().slice(1, 3)).toEqual([2, 0]);
    bar.reset();
    expect(bar.payload()).toEqual([100, 2, 2, 0]);
  });
});

describe('ENERGY on the host', () => {
  it('fills up at the countdown, drains in the race, caps your game power when cracked, eats on request', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let now = 0;
    const host = new Host(gpio, undefined, { now: () => now });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const got: Message[] = [];
    let phase = 0;
    const frames = (n: number) => {
      for (let i = 0; i < n; i++) {
        now += 100;
        for (const msg of cart.poll()) { got.push(msg); if (msg.type === H2C.RACE) phase = msg.payload[0]!; }
        host.tick(now);
      }
    };
    const energy = () => got.filter((g) => g.type === H2C.ENERGY).at(-1)?.payload;
    cart.send(C2H.HELLO, [CartId.RACE]);
    cart.send(C2H.PROFILE, [75, 78, 8, 50, 50, 0, 1]); // FTP 250
    cart.send(C2H.CRIT, [CritAction.START, 1]);
    gpio[PIN.SCENE] = Scene.RIDING;
    writeU16(gpio, PIN.RIDER_POWER, 500); // 2 x FTP
    for (let i = 0; i < 400 && phase !== Phase.RACE; i++) frames(1);
    expect(phase).toBe(Phase.RACE);
    frames(30);
    // full at the start (2 x FTP for 3 s since), fresh kit
    expect(got.filter((g) => g.type === H2C.ENERGY).some((g) => g.payload.join() === '100,2,2,0')).toBe(true);
    expect(energy()![0]).toBeGreaterThan(90);
    expect(energy()!.slice(1, 3)).toEqual([2, 2]);
    // 250 J/s over FTP: empty in ~65 s
    frames(700);
    expect(host.energy.cracked).toBe(true);
    expect(energy()![3]! & 1).toBe(1);
    // a bar: one less, and eating
    cart.send(C2H.CRIT, [CritAction.EAT, 1]);
    frames(5);
    expect(host.energy.bars).toBe(1);
    expect(energy()![2]).toBe(1);
    expect(energy()![3]! & 2).toBe(2);
    // cracked, 500 W count as 212 W; with a full tank they count again
    // (mean speed over 20 s each, the course goes up and down)
    const mean = () => { let v = 0; for (let i = 0; i < 200; i++) { frames(1); v += host.physics.speedMps / 200; } return v; };
    const cracked = mean();
    host.energy.w = ENERGY.wPrimeJ;
    const fresh = mean();
    expect(host.energy.cracked).toBe(false);
    // (slipstream and the start of the fresh 20 s make it less than the watts say)
    expect(fresh).toBeGreaterThan(cracked * 1.08);
  });

  it('the musette adds a bottle and a bar up to the starting kit and says what it added', () => {
    const e = new Energy();
    e.reset();
    expect(e.refill()).toEqual({ bottle: false, bar: false });
    expect(e.take(Food.BOTTLE)).toBe(true);
    expect(e.refill()).toEqual({ bottle: true, bar: false });
    expect([e.bottles, e.bars]).toEqual([ENERGY.bottles, ENERGY.bars]);
  });
});
