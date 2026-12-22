import { describe, expect, it } from 'vitest';
import { Phase } from '../server/crit.mjs';
import { CRIT_TRACKS, feedZoneM, gradeAt, trackOf } from '../server/tracks.mjs';
import { C2H, CartId, CritAction, GPIO_SIZE, H2C, PIN, Scene } from '../src/bridge/layout';
import { writeU16 } from '../src/bridge/live';
import { Mailbox, type Message } from '../src/bridge/mailbox';
import { FEED, FeedZone } from '../src/host/feed';
import { Host } from '../src/host/host';

describe('feed zone', () => {
  it('lies on the flattest stretch of every circuit raced over laps, away from the line', () => {
    // (one-lap climbs and stages have none: the musette comes from the second lap)
    for (const n of CRIT_TRACKS) {
      const t = trackOf(n)!;
      if (t.crit!.laps < 2) continue;
      const at = feedZoneM(t);
      expect(at).toBeGreaterThan(100);
      expect(at).toBeLessThan(t.km * 1000 - 100);
      for (let k = -30; k <= 30; k += 10) expect(Math.abs(gradeAt(t, at + k))).toBeLessThan(2);
    }
  });

  it('opens once a lap from the second; a press grabs, passing by misses', () => {
    const f = new FeedZone();
    const route = 10; // BEACH ROAD: 3 laps
    const lapM = trackOf(route)!.km * 1000;
    const at = feedZoneM(trackOf(route)!);
    // lap 1: nothing
    expect(f.update(Phase.RACE, at, route)).toBe(null);
    // lap 2: in reach 25 m before
    expect(f.update(Phase.RACE, lapM + at - 30, route)).toBe(null);
    expect(f.update(Phase.RACE, lapM + at - 20, route)).toBe('open');
    expect(f.update(Phase.RACE, lapM + at - 10, route)).toBe(null);
    expect(f.grab(1, lapM + at - 5, route)).toBe(true);
    expect(f.active).toBe(false);
    expect(f.update(Phase.RACE, lapM + at, route)).toBe(null);
    // lap 3: passed by without a press
    expect(f.update(Phase.RACE, 2 * lapM + at, route)).toBe('open');
    expect(f.update(Phase.RACE, 2 * lapM + at + FEED.afterM + 5, route)).toBe('missed');
    expect(f.update(Phase.RACE, 2 * lapM + at, route)).toBe(null);
    // the race ends in the window: it closes
    f.reset();
    f.update(Phase.RACE, lapM + at, route);
    expect(f.update(Phase.RESULT, lapM + at, route)).toBe('close');
    expect(f.grab(0, lapM + at, route)).toBe(false);
  });
});

describe('feed zone on the host', () => {
  it('shows FOOD (REPAIR flag 2) in reach, the press refills the kit, then the race state comes back', () => {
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
    const at = (m: number) => {
      const raw = Math.round((m / 1000) * 65536);
      for (let k = 0; k < 4; k++) gpio[PIN.DISTANCE + k] = (raw >>> (8 * k)) & 0xff;
    };
    const repair = () => got.filter((g) => g.type === H2C.REPAIR).at(-1)?.payload;
    cart.send(C2H.HELLO, [CartId.RACE]);
    cart.send(C2H.PROFILE, [75, 78, 8, 50, 50, 0, 1]);
    cart.send(C2H.CRIT, [CritAction.START, 1]);
    gpio[PIN.SCENE] = Scene.RIDING;
    writeU16(gpio, PIN.RIDER_POWER, 250);
    for (let i = 0; i < 400 && phase !== Phase.RACE; i++) frames(1);
    expect(phase).toBe(Phase.RACE);
    const route = host.crit.race!.trackNo;
    const feedM = feedZoneM(trackOf(route)!);
    const lapM = trackOf(route)!.km * 1000;
    // drink both bottles, then reach the feed zone in lap 2
    cart.send(C2H.CRIT, [CritAction.EAT, 0]);
    frames(3);
    cart.send(C2H.CRIT, [CritAction.EAT, 0]);
    frames(3);
    expect(host.energy.bottles).toBe(0);
    at(lapM + feedM - 20);
    frames(10); // the HUD text shares the mailbox: a few frames more
    expect(host.feed.active).toBe(true);
    expect(repair()).toEqual([255, 1, 2]);
    // the cart's press at the feed zone is its tube throw: here a grab
    cart.send(C2H.CRIT, [CritAction.THROW, 2]);
    frames(20); // the HUD text (and the press's result) share the mailbox: a few frames more
    expect(host.feed.active).toBe(false);
    expect(host.energy.bottles).toBe(1);
    expect(repair()![2]).toBe(0);
    expect(host.crit.race!.riders.get(0)!.tubes).toBe(1); // the tube stayed with you
  });
});
