import { describe, expect, it } from 'vitest';
import { Phase } from '../server/crit.mjs';
import { C2H, CartId, CritAction, GPIO_SIZE, H2C, PIN, Scene } from '../src/bridge/layout';
import { writeU16 } from '../src/bridge/live';
import { Mailbox, type Message } from '../src/bridge/mailbox';
import { ENERGY, Energy } from '../src/host/energy';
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

  it('refills twice as fast in the slipstream', () => {
    const wind = new Energy();
    const wheel = new Energy();
    wind.w = wheel.w = 9000;
    wind.step(0.7, 10);
    wheel.step(0.7, 10, true, true);
    expect(wheel.w - 9000).toBeCloseTo((wind.w - 9000) * ENERGY.draft, 0);
  });

  it('BOOST costs a third of the bar, only with a third left', () => {
    const e = new Energy();
    expect(e.boost()).toBe(true);
    expect(e.pct).toBe(67);
    expect(e.boost()).toBe(true);
    expect(e.boost()).toBe(true);
    expect(e.pct).toBe(0);
    expect(e.boost()).toBe(false);
  });

  it('a bottle gives a quarter of the bar over 3 s; two a race', () => {
    const e = new Energy();
    e.w = 5000;
    expect(e.drink()).toBe(true);
    e.step(1, 1);
    expect(e.eating).toBe(true);
    e.step(1, ENERGY.bottle.s);
    expect(e.w).toBeCloseTo(5000 + ENERGY.wPrimeJ / 4, 0);
    expect(e.drink()).toBe(true);
    expect(e.drink()).toBe(false);
    expect(e.payload().slice(1, 3)).toEqual([0, 0]);
    e.reset();
    expect(e.payload()).toEqual([100, 2, 0, 0]);
  });
});

describe('ENERGY on the host', () => {
  it('fills up at the countdown, drains in the race, caps your game power when cracked, drinks on request', () => {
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
    expect(got.filter((g) => g.type === H2C.ENERGY).some((g) => g.payload.join() === '100,2,0,0')).toBe(true);
    expect(energy()![0]).toBeGreaterThan(90);
    expect(energy()!.slice(1, 3)).toEqual([2, 0]);
    // 250 J/s over FTP: empty in ~65 s
    frames(700);
    expect(host.energy.cracked).toBe(true);
    expect(energy()![3]! & 1).toBe(1);
    // a bottle: one less, and drinking
    cart.send(C2H.CRIT, [CritAction.EAT, 0]);
    frames(5);
    expect(host.energy.bottles).toBe(1);
    expect(energy()![1]).toBe(1);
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

  it('the musette adds a bottle up to the starting two', () => {
    const e = new Energy();
    e.reset();
    expect(e.refill()).toBe(false);
    expect(e.drink()).toBe(true);
    expect(e.refill()).toBe(true);
    expect(e.bottles).toBe(ENERGY.bottles);
  });
});
