import { describe, expect, it } from 'vitest';
import { CRIT, CritRace, Fx, Item, Phase, rng } from '../server/crit.mjs';
import { C2H, CartId, CritAction, GPIO_SIZE, H2C, PIN, Scene } from '../src/bridge/layout';
import { readU16, writeU16 } from '../src/bridge/live';
import { Mailbox, type Message } from '../src/bridge/mailbox';
import { CRIT_BOT_ID0, ME } from '../src/host/crit';
import { Host } from '../src/host/host';

const at = (pairs: [number, number][]) => new Map(pairs);

/** a race of riders 1 and 2, already past the countdown */
function racing(seed = 7) {
  const race = new CritRace({ seed });
  race.join(1, { name: 'A' });
  race.join(2, { name: 'B', bot: true });
  let t = 0;
  race.tick((t += CRIT.warmupS), at([]));
  race.tick((t += CRIT.countdownS), at([]));
  expect(race.phase).toBe(Phase.RACE);
  return { race, t: () => t, step: (s: number, m: [number, number][]) => race.tick((t += s), at(m)) };
}

describe('CRIT referee', () => {
  it('runs warm-up, countdown, race, result and back to warm-up', () => {
    const race = new CritRace();
    expect(race.phase).toBe(Phase.OFF);
    race.join(1);
    expect(race.phase).toBe(Phase.WARMUP);
    expect(race.left).toBe(CRIT.warmupS);
    race.tick(CRIT.warmupS, at([]));
    expect(race.phase).toBe(Phase.COUNTDOWN);
    race.tick(CRIT.warmupS + CRIT.countdownS, at([]));
    expect(race.phase).toBe(Phase.RACE);
    const finish = race.tick(100, at([[1, race.laps * race.lapM + 1]]));
    // (crossing the sprint and the climb on the way: primes)
    expect(finish.map((e) => e.kind)).toEqual(['item', 'prime', 'prime', 'finish', 'phase']);
    expect(race.phase).toBe(Phase.RESULT);
    expect(race.result).toEqual([1]);
    race.tick(100 + CRIT.resultS, at([]));
    expect(race.phase).toBe(Phase.WARMUP);
  });

  it('hands out an item at a box, only with an empty slot, the same for the same seed', () => {
    const a = racing(3);
    const b = racing(3);
    for (const r of [a, b]) r.step(1, [[1, 210], [2, 100]]);
    expect(a.race.riders.get(1)!.item).not.toBe(Item.NONE);
    expect(a.race.riders.get(1)!.item).toBe(b.race.riders.get(1)!.item);
    const held = a.race.riders.get(1)!.item;
    a.step(1, [[1, 610], [2, 110]]);
    expect(a.race.riders.get(1)!.item).toBe(held);
  });

  it('weights items by place: the back gets more turbo, the front more defence', () => {
    const count = (place: 'front' | 'back') => {
      const tally = new Map<number, number>();
      for (let seed = 1; seed <= 300; seed++) {
        const race = new CritRace({ seed });
        for (let id = 1; id <= 6; id++) race.join(id);
        race.start();
        for (let id = 1; id <= 6; id++) race.riders.get(id)!.m = id * 10;
        const item = race.roll(place === 'front' ? 6 : 1);
        tally.set(item, (tally.get(item) ?? 0) + 1);
      }
      return tally;
    };
    const front = count('front');
    const back = count('back');
    expect(back.get(Item.TURBO)!).toBeGreaterThan(front.get(Item.TURBO)!);
    expect(front.get(Item.SHIELD)!).toBeGreaterThan(back.get(Item.SHIELD) ?? 0);
    expect(front.get(Item.WIND) ?? 0).toBe(0);
  });

  it('tacks give the next rider a flat; a shield protects and also repairs', () => {
    const { race, step } = racing();
    race.setLane(2, 1); // behind on the same lane
    step(5, [[1, 100], [2, 90]]);
    race.riders.get(1)!.item = Item.TACKS;
    expect(race.use(1)[0]).toMatchObject({ kind: 'use', item: Item.TACKS });
    const hit = step(1, [[1, 105], [2, 95]]);
    expect(hit).toContainEqual({ kind: 'hit', id: 2, fx: Fx.FLAT, by: 1 });
    expect(race.fxOf(2) & Fx.FLAT).toBe(Fx.FLAT);
    race.riders.get(2)!.item = Item.SHIELD;
    race.use(2);
    expect(race.fxOf(2)).toBe(Fx.SHIELD);
    race.riders.get(1)!.item = Item.TACKS;
    race.use(1); // at 97
    expect(step(1, [[1, 110], [2, 100]]).some((e) => e.kind === 'hit')).toBe(false);
    step(CRIT.fxS[Fx.SHIELD]! + 1, [[1, 120], [2, 101]]);
    expect(race.fxOf(2)).toBe(0);
  });

  it('tacks lie on one lane: other lanes ride past, switching off just in time is a dodge', () => {
    const { race, step } = racing();
    race.join(3, { name: 'C' });
    race.riders.get(3)!.racing = true;
    race.setLane(2, 1);
    step(5, [[1, 100], [2, 80], [3, 80]]);
    race.setLane(3, 0); // two lanes over long before
    race.riders.get(1)!.item = Item.TACKS;
    race.use(1); // at 92, lane 1
    expect(race.tacks).toEqual([92 + 16384]);
    step(5, [[1, 110], [2, 85], [3, 85]]);
    race.setLane(2, 2); // swerves off just before
    const past = step(1, [[1, 120], [2, 95], [3, 95]]);
    expect(past).toContainEqual({ kind: 'dodge', id: 2, by: 1 });
    expect(past.some((e) => e.kind === 'hit' || (e.kind === 'dodge' && e.id === 3))).toBe(false);
    expect(race.riders.get(2)!.bank).toBe(CRIT.lanes.dodgeJ);
    expect(race.tacks).toHaveLength(1); // still there for the next one
  });

  it('pushing: alongside on the next lane, both locked in their lanes, it ends when apart', () => {
    const { race, step } = racing();
    race.setLane(2, 2);
    step(5, [[1, 100], [2, 101]]);
    expect(race.pushTarget(1)?.id).toBe(2);
    expect(race.push(1)).toEqual([{ kind: 'push', id: 1, to: 2 }]);
    expect(race.fxOf(1) & Fx.PUSHING).toBe(Fx.PUSHING);
    expect(race.fxOf(2) & Fx.PUSHED).toBe(Fx.PUSHED);
    expect(race.setLane(1, 0)).toBe(false);
    expect(race.setLane(2, 1)).toBe(false);
    expect(step(1, [[1, 105], [2, 106]]).some((e) => e.kind === 'pushEnd')).toBe(false);
    expect(step(1, [[1, 108], [2, 115]])).toContainEqual({ kind: 'pushEnd', id: 1, to: 2 });
    expect(race.fxOf(1) | race.fxOf(2)).toBe(0);
    expect(race.setLane(1, 0)).toBe(true);
    // two lanes apart: nobody to push
    step(1, [[1, 116], [2, 116]]);
    expect(race.push(1)).toEqual([]);
  });

  it('wind hits the leader, not yourself', () => {
    const { race, step } = racing();
    step(1, [[1, 50], [2, 80]]);
    race.riders.get(1)!.item = Item.WIND;
    expect(race.use(1)).toContainEqual({ kind: 'hit', id: 2, fx: Fx.WIND, by: 1 });
    race.riders.get(2)!.item = Item.WIND;
    expect(race.use(2).some((e) => e.kind === 'hit')).toBe(false);
  });

  it('places by finish time, then distance; a late joiner warms up outside the result', () => {
    const { race, step } = racing();
    race.join(3, { name: 'LATE' });
    step(1, [[1, 1000], [2, 1200], [3, 2000]]);
    expect(race.order()).toEqual([2, 1, 3]);
    step(1, [[1, 3201], [2, 3100]]); // the line is at 3200
    expect(race.placeOf(1)).toBe(1);
    expect(race.phase).toBe(Phase.RESULT); // the only human finished
    expect(race.result).toEqual([1, 2]);
  });
});

describe('CRIT places', () => {
  /** `n` people racing, already past the start */
  const people = (n: number) => {
    const race = new CritRace({ seed: 1 });
    for (let id = 1; id <= n; id++) race.join(id, { name: `R${id}` });
    race.tick(CRIT.warmupS, at([]));
    race.tick(CRIT.warmupS + CRIT.countdownS, at([]));
    return { race, step: (s: number, m: [number, number][]) => race.tick(race.t + s, at(m)) };
  };

  it('a photo finish and a sprint within one tick go to who crossed first, not to who joined first', () => {
    const { race, step } = people(3);
    step(100, [[1, 1598], [2, 1599], [3, 1597]]);
    // all three cross the sprint (1600 m) in these 0.2 s: 2 first, then 1, then 3
    const sprint = step(0.2, [[1, 1600.5], [2, 1601.5], [3, 1600]]).filter((e) => e.kind === 'prime');
    expect(sprint.map((e) => e.kind === 'prime' && [e.id, e.points])).toEqual([[2, 5], [1, 3], [3, 1]]);
    step(100, [[1, 3198], [2, 3199], [3, 3190]]);
    const t = race.t;
    const finish = step(0.2, [[1, 3200.5], [2, 3201.5], [3, 3193]]).filter((e) => e.kind === 'finish');
    expect(finish).toEqual([{ kind: 'finish', id: 1, place: 2 }, { kind: 'finish', id: 2, place: 1 }]);
    expect(race.riders.get(2)!.finished).toBeCloseTo(t + 0.2 * (1 / 2.5), 6);
    step(10, [[3, 3201]]);
    expect(race.result).toEqual([2, 1, 3]);
  });

  it('who leaves after finishing stays in the result, who leaves before does not', () => {
    const { race, step } = people(3);
    step(100, [[1, 3000], [2, 2900], [3, 2800]]);
    step(10, [[1, 3300], [2, 2950], [3, 2850]]);
    race.leave(1);
    race.leave(3);
    expect(race.placeOf(2)).toBe(2);
    step(10, [[2, 3201]]);
    expect(race.phase).toBe(Phase.RESULT);
    expect(race.result).toEqual([1, 2]);
    step(1, []);
    expect([...race.riders.keys()]).toEqual([2]); // gone with the race
  });

  it('a race everybody has left ends for the late joiner', () => {
    const { race, step } = people(2);
    step(10, [[1, 100], [2, 100]]);
    race.join(3, { name: 'LATE' });
    race.leave(1);
    race.leave(2);
    step(0.2, []);
    expect(race.phase).toBe(Phase.RESULT);
    step(CRIT.resultS, []);
    expect(race.phase).toBe(Phase.WARMUP);
  });

  it('placeOf counts what order() sorts, ties too', () => {
    const random = rng(3);
    for (let k = 0; k < 200; k++) {
      const race = new CritRace();
      for (let id = 1; id <= 9; id++) {
        race.join(id);
        const r = race.riders.get(id)!;
        r.m = Math.floor(random() * 4);
        r.racing = random() < 0.8;
        r.finished = random() < 0.4 ? Math.floor(random() * 3) : null;
      }
      expect([...race.riders.keys()].map((id) => race.placeOf(id))).toEqual([...race.riders.keys()].map((id) => race.order().indexOf(id) + 1));
    }
    expect(new CritRace().placeOf(1)).toBe(0);
  });
});

describe('CRIT race end', () => {
  it('waits for the people: 45 s after the first person, at most 3 min after the first bot', () => {
    const { race, step } = racing();
    const end = race.laps * race.lapM;
    step(1, [[2, end], [1, end - 800]]); // the bot finishes, you are 800 m behind
    step(CRIT.closeS + 1, [[1, end - 400]]);
    expect(race.phase).toBe(Phase.RACE); // still racing: no person finished yet
    step(10, [[1, end]]);
    expect(race.phase).toBe(Phase.RESULT); // you finished, the last person
    expect(race.result).toEqual([2, 1]);
    const r2 = racing();
    r2.step(1, [[2, end], [1, 100]]);
    r2.step(CRIT.botCloseS + 1, [[1, 200]]);
    expect(r2.race.phase).toBe(Phase.RESULT); // a stalled rider does not block the race forever
  });
});

describe('CRIT on the host', () => {
  it('races you against seven bots: countdown on the line, items, result', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let now = 0;
    const host = new Host(gpio, undefined, { now: () => now });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const got: Message[] = [];
    let m = 0;
    let phase = 0;
    const frames = (n: number, ms = 100) => {
      for (let i = 0; i < n; i++) {
        now += ms;
        for (const msg of cart.poll()) {
          got.push(msg);
          if (msg.type === H2C.RACE) phase = msg.payload[0]!;
        }
        host.tick(now);
        // the cart: holds you on the line in the countdown, else rides
        m = phase === Phase.COUNTDOWN ? 0 : m + (readU16(gpio, PIN.RIDE_SPEED) / 100 / 3.6) * ms / 1000;
        const raw = Math.round((m / 1000) * 65536);
        for (let k = 0; k < 4; k++) gpio[PIN.DISTANCE + k] = (raw >>> (8 * k)) & 0xff;
      }
    };
    cart.send(C2H.HELLO, [CartId.RIDE]);
    cart.send(C2H.PROFILE, [75, 78, 8, 50, 50, 0, 1]);
    cart.send(C2H.CRIT, [CritAction.START, 1]);
    gpio[PIN.SCENE] = Scene.RIDING;
    writeU16(gpio, PIN.RIDER_POWER, 250); // at FTP: mid-field
    frames(30);
    expect(host.crit.active).toBe(true);
    host.crit.race!.random = rng(42); // a fixed seed: the same items every run
    host.crit.bots!.random = rng(43); // and the same bot decisions
    expect(host.companions.active).toBe(false);
    expect(got.filter((g) => g.type === H2C.RIDER)).toHaveLength(7);
    frames((CRIT.warmupS - 2) * 10);
    expect(phase).toBe(Phase.COUNTDOWN);
    expect(host.physics.speedMps).toBe(0);
    frames(CRIT.countdownS * 10);
    expect(phase).toBe(Phase.RACE);
    let picked = false;
    for (let s = 0; s < 15 * 60 && phase === Phase.RACE; s++) {
      frames(10);
      const race = got.filter((g) => g.type === H2C.RACE).at(-1)!.payload;
      if (race[6]) { picked = true; cart.send(C2H.CRIT, [CritAction.USE]); }
      // a flat: pump on the beat (good strokes)
      const repair = got.filter((g) => g.type === H2C.REPAIR).at(-1)?.payload;
      if (repair && repair[0]! <= 100) cart.send(C2H.CRIT, [CritAction.PUMP, 1]);
    }
    expect(picked).toBe(true);
    expect(phase).toBe(Phase.RESULT);
    const result = got.find((g) => g.type === H2C.RESULT)!.payload;
    expect(result[0]).toBe(8);
    expect(result.slice(1)).toContain(ME);
    expect(result.slice(1).filter((id) => id >= CRIT_BOT_ID0)).toHaveLength(7);
    const place = result.slice(1).indexOf(ME) + 1;
    // the cart shows the result as a host panel, you highlighted
    const panel = String.fromCharCode(...got.find((g) => g.type === H2C.PANEL)!.payload.slice(1)).split('\n');
    // the order, then the sprint and climb winners
    expect(panel).toHaveLength(10);
    expect(panel[8]).toMatch(/^\*?sprint: \w+ \d+$/);
    expect(panel[9]).toMatch(/^\*?climb: \w+ \d+$/);
    expect(panel[place - 1]).toBe(`*${place}. you`);
    // at FTP and firing every item, but no sprint: the rubber band keeps the bunch
    // together, so even the hobby rider may come past in the last 500 m; not last
    expect(place).toBeLessThan(8);
  });

  it('items reach your trainer only with ITEM FX on, capped', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const host = new Host(gpio, undefined, { now: () => 0 });
    host.crit.start(true);
    const race = host.crit.race!;
    race.start();
    race.riders.get(ME)!.fx.set(Fx.WIND, 99);
    expect(host.crit.gradeOffsetPct).toBe(1.5);
    expect(host.crit.powerFactor).toBeCloseTo(0.85);
    // a flat: you stand, the trainer goes light (capped)
    race.riders.get(ME)!.fx.set(Fx.FLAT, 99).set(Fx.TURBO, 99);
    expect(host.crit.gradeOffsetPct).toBe(-3);
    expect(host.crit.powerFactor).toBe(0);
    host.crit.itemFx = false;
    expect(host.crit.gradeOffsetPct).toBe(0);
  });

  it('fairness REAL rides your own body and watts, ARCADE the reference body relative to FTP', () => {
    const speed = (real: boolean) => {
      const gpio = new Array<number>(GPIO_SIZE).fill(0);
      let now = 0;
      const host = new Host(gpio, undefined, { now: () => now });
      const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
      host.start();
      // a light rider (60 kg) at 250 W FTP: 4.2 W/kg against the reference 3.3
      cart.send(C2H.PROFILE, [60, 70, 7, 50, 50, 0, 0]);
      cart.send(C2H.CRIT, [CritAction.START, 1, real ? 1 : 0]);
      gpio[PIN.SCENE] = Scene.RIDING;
      for (let i = 0; i < 5; i++) { now += 100; cart.poll(); host.tick(now); }
      host.crit.race!.start();
      host.crit.race!.riders.forEach((r) => r.fx.clear());
      writeU16(gpio, PIN.RIDER_POWER, 250);
      for (let i = 0; i < 600; i++) { now += 100; cart.poll(); host.tick(now); }
      return host.physics.speedMps;
    };
    const real = speed(true);
    const arcade = speed(false);
    expect(real).toBeGreaterThan(arcade); // lighter and smaller: faster in REAL
    expect(arcade).toBeGreaterThan(5);
  });

  it('tells the cart where tacks lie and marks laps in the recording', async () => {
    const { MemoryRideStore } = await import('../src/record/store');
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let now = 0;
    const host = new Host(gpio, undefined, { now: () => now, clock: () => now, store: new MemoryRideStore() });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const got: Message[] = [];
    const frames = (n: number) => { for (let i = 0; i < n; i++) { now += 100; got.push(...cart.poll()); host.tick(now); } };
    cart.send(C2H.CRIT, [CritAction.START, 1, 0]);
    gpio[PIN.SCENE] = Scene.RIDING;
    writeU16(gpio, PIN.RIDER_POWER, 200);
    frames(20);
    const race = host.crit.race!;
    race.start();
    frames(20);
    race.riders.get(ME)!.m = 500;
    race.riders.get(ME)!.item = Item.TACKS;
    host.crit.use();
    frames(10);
    const tacks = got.filter((g) => g.type === H2C.TACKS).at(-1)!.payload;
    const wire = 500 - CRIT.tacksBackM + 1 * 16384; // you ride in the middle lane
    expect(tacks).toEqual([1, wire & 0xff, wire >> 8]);
    expect(host.recorder!.ride!.laps).toEqual([2]); // the race starts a lap after the warm-up
  });
});
