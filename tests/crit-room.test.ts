import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { CRIT, CritRace, Fx, Item, Phase } from '../server/crit.mjs';
import { CRIT_ROUTE, REF, circuitGrade, draftFactor, fxPower, stepSpeed } from '../server/crit-bots.mjs';
import { MsgType, decode, encode, type NetMessage, type RiderState } from '../server/protocol.mjs';
import { Rooms } from '../server/rooms.mjs';
import { draftFactor as hostDraft } from '../src/physics/draft';
import { DEFAULT_PROFILE, RidePhysics } from '../src/physics/ride';

class FakeConn extends EventEmitter {
  got: NetMessage[] = [];
  send(b: Uint8Array) { this.got.push(decode(b)!); }
  close() { this.emit('close'); }
  say(m: NetMessage) { this.emit('message', encode(m)); }
  of<T extends NetMessage['type']>(type: T) { return this.got.filter((m) => m.type === type) as Extract<NetMessage, { type: T }>[]; }
}
const state = (distanceM: number, speedKmh = 36): RiderState => ({ distanceM, speedKmh, powerW: 250, heartRate: 150, cadenceRpm: 90, wattsPerKg: 3.3, flags: 0 });

describe('shared CRIT bots', () => {
  it('ride the same physics as the host (reference body)', () => {
    const host = new RidePhysics();
    const profile = { ...DEFAULT_PROFILE, riderKg: REF.riderKg, heightCm: REF.heightCm, bikeKg: REF.bikeKg };
    let v = 0;
    for (let i = 0; i < 600; i++) {
      const grade = circuitGrade(i * 3);
      host.step(260, grade, 0.1, profile, 0.2);
      v = stepSpeed(v, 260, grade, 0.2, 0.1);
    }
    expect(v).toBeCloseTo(host.speedMps, 6);
  });

  it('use the same slipstream as the host', () => {
    for (const gaps of [[1], [3, 8, 14], [20], [-2, 0.4], [2, 2, 2, 2, 2, 2]]) expect(draftFactor(gaps)).toBeCloseTo(hostDraft(gaps), 10);
  });

  it('know the circuit: two climbs a lap, closed loop, moderate grades', () => {
    expect(circuitGrade(0)).toBeCloseTo(circuitGrade(1600), 6);
    const grades = Array.from({ length: 160 }, (_, i) => circuitGrade(i * 10));
    expect(Math.max(...grades)).toBeLessThan(10);
    expect(Math.min(...grades)).toBeGreaterThan(-10);
    const climbs = grades.filter((g, i) => g > 1 && (grades[i - 1] ?? grades[159]!) <= 1).length;
    expect(climbs).toBe(2);
  });
});

describe('CRIT race rooms on the server', () => {
  function room() {
    let now = 0;
    const rooms = new Rooms({ now: () => now });
    const join = (name: string, real = false) => {
      const c = new FakeConn();
      rooms.attach(c);
      c.say({ type: MsgType.JOIN, code: 'RACE2', route: CRIT_ROUTE, jersey: 0, public: true, real, name });
      return c;
    };
    const run = (seconds: number, ride: (t: number) => void = () => {}) => {
      for (let i = 0; i < seconds * 5; i++) { now += 200; ride(now / 1000); rooms.tick(); }
    };
    return { rooms, join, run };
  }

  it('fills the field with bots and refills between races', () => {
    const { rooms, join, run } = room();
    const a = join('ANNA');
    run(1);
    expect(a.of(MsgType.PEER).filter((p) => p.id >= 200)).toHaveLength(7);
    const b = join('BEN');
    expect(b.of(MsgType.PEER).filter((p) => p.id >= 200)).toHaveLength(7); // the newcomer learns the bots
    run(1);
    expect(a.of(MsgType.GONE).map((g) => g.id)).toEqual([206]); // one bot makes room
    expect(rooms.rooms.get('RACE2')!.crit!.bots.list).toHaveLength(6);
    expect(a.of(MsgType.RACE).at(-1)!.race[0]).toBe(Phase.WARMUP);
  });

  it('referees a race between two people and six bots, with items, to the result', () => {
    const { rooms, join, run } = room();
    const a = join('ANNA');
    const b = join('BEN');
    // both people ride steady; their carts reset to 0 in the countdown
    const m = { a: 0, b: 0 };
    let phase = 0;
    const ride = () => {
      phase = a.of(MsgType.RACE).at(-1)?.race[0] ?? 0;
      if (phase === Phase.COUNTDOWN) { m.a = 0; m.b = 0; } else { m.a += 9.5 * 0.2; m.b += 9 * 0.2; }
      a.say({ type: MsgType.STATE, state: state(m.a) });
      b.say({ type: MsgType.STATE, state: state(m.b) });
    };
    run(CRIT.warmupS + CRIT.countdownS + 1, ride);
    expect(phase).toBe(Phase.RACE);
    expect(rooms.rooms.get('RACE2')!.crit!.race.riders.size).toBe(8);
    let used = false;
    for (let s = 0; s < 900 && phase === Phase.RACE; s++) {
      run(1, ride);
      if (!used && (a.of(MsgType.RACE).at(-1)!.race[6] ?? 0) !== Item.NONE) { a.say({ type: MsgType.USE }); used = true; }
    }
    expect(used).toBe(true);
    expect(phase).toBe(Phase.RESULT);
    const result = a.of(MsgType.RESULT)[0]!.ids;
    expect(result).toHaveLength(8);
    expect(result.indexOf(1)).toBeLessThan(result.indexOf(2)); // ANNA was faster than BEN
    expect(b.of(MsgType.RESULT)[0]!.ids).toEqual(result);
    const last = a.of(MsgType.RACE).at(-1)!.race;
    expect(last[4]).toBe(result.indexOf(1) + 1); // your place
    expect(last[5]).toBe(8);
  });

  it('a hit reaches the rider as an effect bit', () => {
    const { rooms, join, run } = room();
    const a = join('ANNA');
    const b = join('BEN');
    run(CRIT.warmupS + CRIT.countdownS + 1);
    const race = rooms.rooms.get('RACE2')!.crit!.race;
    a.say({ type: MsgType.STATE, state: state(300) });
    b.say({ type: MsgType.STATE, state: state(320) });
    run(0.4);
    race.riders.get(1)!.item = Item.WIND;
    a.say({ type: MsgType.USE });
    run(0.4);
    const leader = race.order().find((id) => race.riders.get(id)!.racing)!;
    expect(race.fxOf(leader) & Fx.WIND).toBe(Fx.WIND);
    if (leader === 2) expect((b.of(MsgType.RACE).at(-1)!.race[7]! & Fx.WIND)).toBe(Fx.WIND);
  });
});

describe('CRIT rules and tacks over the wire', () => {
  it('encodes RULES, TACKS and the JOIN flags', () => {
    expect(decode(encode({ type: MsgType.RULES, real: true }))).toEqual({ type: MsgType.RULES, real: true, cup: false });
    expect(decode(encode({ type: MsgType.TACKS, at: [0, 812, 4790] }))).toEqual({ type: MsgType.TACKS, at: [0, 812, 4790] });
    expect(decode(encode({ type: MsgType.TACKS, at: [] }))).toEqual({ type: MsgType.TACKS, at: [] });
    const j = decode(encode({ type: MsgType.JOIN, code: 'RACE2', route: 4, jersey: 1, public: false, real: true, name: 'A' }));
    expect(j).toMatchObject({ public: false, real: true });
    expect(decode(encode({ type: MsgType.JOIN, code: 'RACE2', route: 4, jersey: 1, public: true, name: 'A' }))).toMatchObject({ public: true, real: false });
  });

  it('the room keeps the fairness of the rider who opened it and shows tacks on the road', () => {
    let now = 0;
    const rooms = new Rooms({ now: () => now });
    const join = (name: string, real: boolean) => {
      const c = new FakeConn();
      rooms.attach(c);
      c.say({ type: MsgType.JOIN, code: 'RACE4', route: CRIT_ROUTE, jersey: 0, public: false, real, name });
      return c;
    };
    const a = join('ANNA', true);
    const b = join('BEN', false);
    expect(a.of(MsgType.RULES)).toEqual([{ type: MsgType.RULES, real: true, cup: false }]);
    expect(b.of(MsgType.RULES)).toEqual([{ type: MsgType.RULES, real: true, cup: false }]);
    const run = (s: number) => { for (let i = 0; i < s * 5; i++) { now += 200; rooms.tick(); } };
    run(CRIT.warmupS + CRIT.countdownS + 1);
    const race = rooms.rooms.get('RACE4')!.crit!.race;
    a.say({ type: MsgType.STATE, state: state(300) });
    run(0.4);
    race.riders.get(1)!.item = Item.TACKS;
    a.say({ type: MsgType.USE });
    run(0.4);
    expect(b.of(MsgType.TACKS).at(-1)!.at).toEqual([300 - CRIT.tacksBackM + 16384]);
    // a newcomer sees them too
    const c = join('CARL', false);
    expect(c.of(MsgType.TACKS).at(-1)!.at).toEqual([300 - CRIT.tacksBackM + 16384]);
  });

  it('the item in your hand is gone when you finish', () => {
    const race = new CritRace();
    race.join(1);
    race.join(2);
    race.tick(CRIT.warmupS + 0.1, new Map());
    race.tick(CRIT.warmupS + CRIT.countdownS + 0.2, new Map());
    expect(race.phase).toBe(Phase.RACE);
    race.riders.get(1)!.item = Item.TURBO;
    race.tick(100, new Map([[1, 10_000], [2, 100]]));
    expect(race.riders.get(1)!.item).toBe(Item.NONE);
  });
});

describe('a race room in the browser host', () => {
  it('forwards race state and result to the cart, holds you in the countdown and fires items at the server', async () => {
    const { C2H, CritAction, GPIO_SIZE, H2C, PIN, RoomAction, Scene } = await import('../src/bridge/layout');
    const { Mailbox } = await import('../src/bridge/mailbox');
    const { writeU16 } = await import('../src/bridge/live');
    const { Host } = await import('../src/host/host');
    const { loopbackTransport } = await import('../src/net/transport');
    let now = 0;
    const rooms = new Rooms({ now: () => now });
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const host = new Host(gpio, undefined, { now: () => now, group: { transport: loopbackTransport(rooms), name: () => 'ANNA' } });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const got: { type: number; payload: number[] }[] = [];
    const frames = async (n: number) => {
      for (let i = 0; i < n; i++) {
        now += 100;
        got.push(...cart.poll());
        host.tick(now);
        if (i % 2 === 0) rooms.tick();
        for (let k = 0; k < 4; k++) await Promise.resolve();
      }
    };
    cart.send(C2H.ROOM, [RoomAction.JOIN, CRIT_ROUTE, 1, 0, ...[...'RACE3'].map((c) => c.charCodeAt(0))]);
    cart.send(C2H.CRIT, [CritAction.FX, 1]);
    gpio[PIN.SCENE] = Scene.RIDING;
    writeU16(gpio, PIN.RIDER_POWER, 250);
    await frames(30);
    const race = () => got.filter((g) => g.type === H2C.RACE).at(-1)?.payload ?? [];
    expect(race()[0]).toBe(Phase.WARMUP);
    expect(got.filter((g) => g.type === H2C.RIDER && g.payload[0]! >= 200)).toHaveLength(7);
    await frames((CRIT.warmupS - 1) * 10);
    expect(race()[0]).toBe(Phase.COUNTDOWN);
    await frames(5);
    expect(host.physics.speedMps).toBe(0); // on the line
    const room = rooms.rooms.get('RACE3')!;
    room.crit!.race.tick(1e6, new Map()); // skip ahead: the countdown ends
    await frames(10);
    expect(race()[0]).toBe(Phase.RACE);
    room.crit!.race.riders.get(1)!.item = Item.TURBO;
    cart.send(C2H.CRIT, [CritAction.USE]);
    await frames(10);
    expect(room.crit!.race.fxOf(1) & Fx.TURBO).toBe(Fx.TURBO);
    expect(race()[7]! & Fx.TURBO).toBe(Fx.TURBO);
    // the race ends: ANNA's id becomes 0 (you) for the cart
    room.crit!.race.riders.get(1)!.m = 10_000;
    room.crit!.race.tick(1e6 + 1, new Map([[1, 10_001]]));
    room.crit!.race.result = [203, 1, 200];
    rooms.rooms.get('RACE3')!.riders.forEach((r) => (r as { conn: { send(b: Uint8Array): void } }).conn.send(encode({ type: MsgType.RESULT, ids: [203, 1, 200] })));
    await frames(10);
    expect(got.find((g) => g.type === H2C.RESULT)?.payload).toEqual([3, 203, 0, 200]);
  });
});

describe('bot rider types', async () => {
  const { BOT_PROFILES, BOT_TYPES, CritBots, botPower, bodyOf } = await import('../server/crit-bots.mjs');
  const BOT_SKILLS = await import('../server/crit-bots.mjs');
  it('have amateur bodies and FTPs (2.5-3.8 W/kg)', () => {
    for (const p of BOT_PROFILES) {
      expect(p.kg).toBeGreaterThanOrEqual(55);
      expect(p.kg).toBeLessThanOrEqual(90);
      expect(p.ftpW / p.kg).toBeGreaterThanOrEqual(2.5);
      expect(p.ftpW / p.kg).toBeLessThanOrEqual(3.8);
    }
    expect(new Set(BOT_PROFILES.map((p) => p.type)).size).toBe(7);
  });

  it('ride to their type: the climber goes uphill, the rouleur on the flat, the sprinter in the final', () => {
    const bunch = new CritBots(new CritRace());
    bunch.fill(7);
    const bot = (type: string) => bunch.list.find((b) => b.type === type)!;
    const steady = (type: string, grade: number) => {
      const b = bot(type);
      let v = 5;
      for (let i = 0; i < 3000; i++) v = stepSpeed(v, botPower(b, grade, 5000, Phase.RACE, false), grade, 0, 0.1, b.body);
      return v;
    };
    const up = (t: string) => steady(t, 6);
    const flat = (t: string) => steady(t, 0);
    expect(up('climber')).toBeGreaterThan(Math.max(up('rouleur'), up('sprinter'), up('diesel')));
    expect(flat('rouleur')).toBeGreaterThan(Math.max(flat('climber'), flat('puncheur'), flat('hobby')));
    expect(flat('sprinter')).toBeGreaterThan(flat('climber'));
    const s = bot('sprinter');
    expect(botPower(s, 0, 200, Phase.RACE, false) / botPower(s, 0, 2000, Phase.RACE, false)).toBeCloseTo(BOT_TYPES.sprinter.sprint);
    expect(bodyOf(59, 168).mass).toBe(67);
  });

  it('get stronger or weaker by start pen', () => {
    const a = new CritBots(new CritRace(), { strength: 1.25 });
    const d = new CritBots(new CritRace(), { strength: 0.7 });
    a.fill(7);
    d.fill(7);
    expect(a.list[0]!.ftpW).toBe(Math.round(BOT_PROFILES[0]!.ftpW * 1.25 * 0.96)); // NORMAL skill on top
    expect(d.list[6]!.ftpW).toBe(Math.round(BOT_PROFILES[6]!.ftpW * 0.7 * 0.96));
  });

  it('race like kart AI on three levels: stronger, quicker off the line, cleverer with items', () => {
    const { SKILL } = BOT_SKILLS;
    expect(SKILL.EASY.strength).toBeLessThan(SKILL.NORMAL.strength);
    expect(SKILL.HARD.react[1]).toBeLessThan(SKILL.EASY.react[0]);
    // a full race against each level: you at FTP finish further back the harder it gets
    const place = (skill: string, seed: number) => {
      const race = new CritRace({ seed });
      const bots = new CritBots(race, { skill, seed });
      race.join(1, { name: 'YOU' });
      bots.fill(7);
      let t = 0;
      let v = 0;
      let m = 0;
      while (race.phase !== Phase.RACE) { t += 0.2; bots.tick(0.2, [0]); race.tick(t, new Map()); }
      while (race.phase === Phase.RACE && t < 2000) {
        t += 0.2;
        bots.tick(0.2, [m]);
        v = stepSpeed(v, 250, circuitGrade(m), draftFactor(bots.list.map((b) => b.m - m)), 0.2);
        m += v * 0.2;
        race.tick(t, new Map([[1, m], ...bots.list.map((b) => [b.id, b.m] as [number, number])]));
        bots.useItems([m]);
      }
      return race.result.indexOf(1) + 1;
    };
    // over three races each
    const [easy, normal, hard] = ['EASY', 'NORMAL', 'HARD'].map((s) => [5, 6, 7].map((seed) => place(s, seed)).reduce((a, b) => a + b, 0));
    expect(easy).toBeLessThanOrEqual(normal!);
    expect(normal).toBeLessThan(hard!);
    expect(hard).toBeLessThan(3 * 8); // still ahead of the hobby rider
  }, 60_000);

  it('stay in the wheel instead of riding past, and crack when W\' is spent', () => {
    const race = new CritRace({ seed: 2 });
    const bots = new CritBots(race);
    race.join(1);
    bots.fill(7);
    race.start();
    const b = bots.list.find((x) => x.type === 'diesel')!;
    const others = bots.list.filter((x) => x !== b);
    others.forEach((o, i) => { o.m = -500 - i; });
    b.m = 100;
    const free = bots.racePower(b, 0, [200], 1);
    const wheel = bots.racePower(b, 0, [101], 1);
    const chase = bots.racePower(b, 0, [115], 1);
    expect(wheel).toBeLessThan(free);
    expect(chase).toBeGreaterThan(free);
    b.cracked = true;
    expect(bots.racePower(b, 0, [115], 1)).toBeLessThanOrEqual(b.ftpW * 0.85);
  });
});

describe('PULL: slipstream given is banked as BOOST', () => {
  const ride = (gap: number, s: number) => {
    const race = new CritRace({ seed: 1 });
    race.join(1);
    race.join(2);
    race.start();
    let t = race.t;
    for (let i = 1; i <= s * 5; i++) {
      t += 0.2;
      const m = i * 0.2 * 11; // 40 km/h
      race.tick(t, new Map([[1, m + gap], [2, m]]));
    }
    return race;
  };

  it('pays the rider in front for the watts saved behind him, and only him', () => {
    const race = ride(1, 20);
    expect(race.pullOf(1).towing).toBe(1);
    expect(race.pullOf(1).pct).toBeGreaterThan(30); // ~40 J/s for 20 s of 1500
    expect(race.pullOf(1).pct).toBeLessThan(80);
    expect(race.pullOf(2)).toEqual({ pct: 0, towing: 0 });
    expect(ride(10, 20).pullOf(1).pct).toBe(0); // too far back for a slipstream
    expect(ride(1, 120).pullOf(1).pct).toBe(100); // capped
  });

  it('turns the bank into BOOST on USE without an item', () => {
    const race = ride(1, 30);
    const bank = race.pullOf(1).pct;
    race.riders.get(1)!.item = Item.NONE; // USE fires a held item first
    race.riders.get(2)!.item = Item.NONE;
    const ev = race.use(1);
    expect(ev[0]).toMatchObject({ kind: 'boost', id: 1 });
    expect(race.fxOf(1) & Fx.BOOST).toBeTruthy();
    expect(race.pullOf(1).pct).toBe(0);
    expect((ev[0] as unknown as { s: number }).s).toBeCloseTo((bank / 100) * CRIT.pull.capJ / CRIT.pull.rateW, 0);
    expect(race.use(2)).toEqual([]); // nothing banked
    expect(fxPower(Fx.BOOST)).toBe(1.25);
  });

  it('gives a person BOOST paid from the energy bar (no bank needed), and counts the seconds towing', () => {
    const race = ride(1, 30);
    race.riders.get(2)!.item = Item.NONE;
    expect(race.use(2, true)).toEqual([{ kind: 'boost', id: 2, s: CRIT.pull.boostS }]);
    expect(race.fxOf(2) & Fx.BOOST).toBeTruthy();
    expect(race.use(2, true)).toEqual([]); // one at a time
    expect(race.riders.get(1)!.towS).toBeGreaterThan(20); // rider 1 led for most of the 30 s
    expect(race.riders.get(2)!.towS ?? 0).toBe(0);
  });
});

describe('flats are repaired: pedal, pump, help, a thrown tube', () => {
  const setup = () => {
    const race = new CritRace({ seed: 1 });
    for (const id of [1, 2, 3]) race.join(id);
    race.start();
    for (const r of race.riders.values()) r.item = Item.NONE;
    return race;
  };
  const tickAt = (race: CritRace, s: number, m: Record<number, number>) => {
    let t = race.t;
    const out = [];
    for (let i = 0; i < s * 5; i++) { t += 0.2; out.push(...race.tick(t, new Map(Object.entries(m).map(([k, v]) => [Number(k), v])))); }
    return out;
  };

  it('stops you until the spare tube is in: 10 s of easy pedalling, or a patch without one', () => {
    const race = setup();
    tickAt(race, 1, { 1: 100, 2: 50, 3: 0 });
    race.puncture(race.riders.get(1)!);
    expect(race.fxOf(1) & Fx.FLAT).toBeTruthy();
    expect(fxPower(race.fxOf(1))).toBe(0);
    expect(race.repairOf(1)).toEqual([0, 0, 0]); // the spare is used
    tickAt(race, 9, { 1: 100, 2: 50, 3: 0 });
    expect(race.repairOf(1)[0]).toBeGreaterThan(85);
    const ev = tickAt(race, 1.2, { 1: 100, 2: 50, 3: 0 });
    expect(ev).toContainEqual({ kind: 'fixed', id: 1 });
    expect(race.fxOf(1) & Fx.FLAT).toBe(0);
    // the next one is a patch: twice as long, and no pedalling no progress
    race.puncture(race.riders.get(1)!);
    race.pedaling = () => false;
    tickAt(race, 5, { 1: 100, 2: 50, 3: 0 });
    expect(race.repairOf(1)[0]).toBe(0);
    race.pedaling = () => true;
    tickAt(race, 10, { 1: 100, 2: 50, 3: 0 });
    expect(race.repairOf(1)[0]).toBeGreaterThan(45);
    expect(race.repairOf(1)[0]).toBeLessThan(55);
  });

  it('the service motorbike brings a spare tube to whoever rode 45 s without one', () => {
    const race = setup();
    tickAt(race, 1, { 1: 100, 2: 50, 3: 0 });
    race.puncture(race.riders.get(1)!);
    // not while the flat is fixed: the clock starts after it
    const fix = tickAt(race, 11, { 1: 100, 2: 50, 3: 0 });
    expect(fix).toContainEqual({ kind: 'fixed', id: 1 });
    expect(fix.filter((e) => e.kind === 'moto')).toEqual([]);
    expect(race.repairOf(1)[1]).toBe(0);
    expect(tickAt(race, 40, { 1: 100, 2: 50, 3: 0 }).filter((e) => e.kind === 'moto')).toEqual([]);
    const ev = tickAt(race, 6, { 1: 100, 2: 50, 3: 0 });
    expect(ev.filter((e) => e.kind === 'moto')).toEqual([{ kind: 'moto', id: 1 }]);
    expect(race.repairOf(1)[1]).toBe(1);
    // whoever still has theirs gets nothing
    expect(race.riders.get(2)!.tubes).toBe(1);
  });

  it('pumps faster with good timing, slower with misses, one stroke at a time', () => {
    const race = setup();
    race.pedaling = () => false;
    race.puncture(race.riders.get(1)!);
    race.pump(1, 2);
    race.pump(1, 2); // too soon after the last stroke
    expect(race.repairOf(1)[0]).toBe(12);
    tickAt(race, 0.4, { 1: 0, 2: 500, 3: 900 });
    race.pump(1, 0);
    expect(race.repairOf(1)[0]).toBe(7);
    let fixed = false;
    for (let i = 0; i < 20 && !fixed; i++) {
      tickAt(race, 0.4, { 1: 0, 2: 500, 3: 900 });
      fixed = race.pump(1, 1).some((e) => e.kind === 'fixed');
    }
    expect(fixed).toBe(true);
  });

  it('goes faster with somebody stopped beside you', () => {
    const race = setup();
    race.pedaling = () => false;
    tickAt(race, 1, { 1: 100, 2: 80, 3: 0 });
    race.puncture(race.riders.get(1)!);
    tickAt(race, 5, { 1: 100, 2: 98, 3: 0 }); // 2 stands beside you, 3 far back
    expect(race.repairOf(1)[0]).toBeGreaterThanOrEqual(19);
    expect(race.repairOf(1)[0]).toBeLessThanOrEqual(21);
  });

  it('lets a rider passing by throw his spare tube: a hit turns a patch job into a tube and pays PULL', () => {
    const race = setup();
    race.pedaling = () => false;
    tickAt(race, 1, { 1: 300, 2: 200, 3: 100 });
    race.riders.get(1)!.tubes = 0;
    race.puncture(race.riders.get(1)!);
    expect(race.riders.get(1)!.flat!.patch).toBe(true);
    expect(race.throwTarget(2)).toBeNull(); // 100 m back: too far
    tickAt(race, 0.2, { 1: 300, 2: 292, 3: 100 });
    expect(race.repairOf(2)).toEqual([255, 1, 1]);
    const ev = race.throwTube(2, 1);
    expect(ev).toEqual([{ kind: 'throw', id: 2, to: 1, hit: true }]);
    expect(race.riders.get(1)!.flat!.patch).toBe(false);
    expect(race.repairOf(1)[0]).toBe(CRIT.repair.throwPct);
    expect(race.repairOf(2)).toEqual([255, 0, 0]); // his tube is gone
    expect(race.pullOf(2).pct).toBe(Math.round(CRIT.repair.throwJ / CRIT.pull.capJ * 100));
    // a miss: the tube is lost on the road
    tickAt(race, 0.2, { 1: 300, 2: 292, 3: 296 });
    expect(race.throwTube(3, 0)).toEqual([{ kind: 'throw', id: 3, to: 1, hit: false }]);
    expect(race.riders.get(3)!.tubes).toBe(0);
  });

  it('encodes pump and throw on USE, and REPAIR', () => {
    expect(decode(encode({ type: MsgType.USE }))).toEqual({ type: MsgType.USE });
    expect(decode(encode({ type: MsgType.USE, action: 1, q: 2 }))).toEqual({ type: MsgType.USE, action: 1, q: 2 });
    expect(decode(encode({ type: MsgType.REPAIR, repair: [255, 1, 0] }))).toEqual({ type: MsgType.REPAIR, repair: [255, 1, 0] });
  });
});
