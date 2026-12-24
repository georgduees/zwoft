import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { Phase } from '../server/crit.mjs';
import { CUP, CUPS } from '../server/cup.mjs';
import { MsgType, decode, encode, type NetMessage, type RiderState } from '../server/protocol.mjs';
import { Rooms } from '../server/rooms.mjs';
import { trackOf } from '../server/tracks.mjs';
import { C2H, GPIO_SIZE, H2C, PIN, RoomAction, Scene } from '../src/bridge/layout';
import { writeU16 } from '../src/bridge/live';
import { Mailbox, type Message } from '../src/bridge/mailbox';
import { createMockBluetooth } from '../src/ble/mock';
import { Host } from '../src/host/host';
import { loopbackTransport } from '../src/net/transport';

class FakeConn extends EventEmitter {
  got: NetMessage[] = [];
  send(b: Uint8Array) { this.got.push(decode(b)!); }
  close() { this.emit('close'); }
  say(m: NetMessage) { this.emit('message', encode(m)); }
  of<T extends NetMessage['type']>(type: T) { return this.got.filter((m) => m.type === type) as Extract<NetMessage, { type: T }>[]; }
}
const state = (distanceM: number): RiderState => ({ distanceM, speedKmh: 36, powerW: 250, heartRate: 150, cadenceRpm: 90, wattsPerKg: 3.3, flags: 0 });

describe('cup protocol', () => {
  it('carries the cup flag, CUP standings and TRACK', () => {
    const join = decode(encode({ type: MsgType.JOIN, code: 'CUPAA', route: 4, jersey: 1, public: true, cup: true, name: 'ANNA' }));
    expect(join).toMatchObject({ public: true, real: false, cup: true });
    expect(decode(encode({ type: MsgType.RULES, real: true, cup: true }))).toEqual({ type: MsgType.RULES, real: true, cup: true });
    const cup = { type: MsgType.CUP, round: 2, races: 4, over: false, standings: [[1, 18], [200, 16]] as [number, number][], white: [200, 93] as [number, number] } as const;
    expect(decode(encode(cup))).toEqual(cup);
    // no white jersey yet
    expect(decode(encode({ ...cup, white: null }))).toEqual({ ...cup, white: null });
    expect(decode(encode({ type: MsgType.TRACK, route: 6 }))).toEqual({ type: MsgType.TRACK, route: 6 });
  });
});

describe('cup race rooms on the server', () => {
  it('race the tracks in a row: CUP before RESULT, then TRACK and a new race; at the end TRACK 0 and a new cup', () => {
    let now = 0;
    const rooms = new Rooms({ now: () => now });
    const anna = new FakeConn();
    rooms.attach(anna);
    anna.say({ type: MsgType.JOIN, code: 'CUPAA', route: 4, jersey: 0, public: true, cup: true, name: 'ANNA' });
    expect(anna.of(MsgType.RULES)[0]).toMatchObject({ cup: true });
    expect(rooms.list()[0]!.route).toBe(CUPS[1]!.tracks[0]);
    const phase = () => anna.of(MsgType.RACE).at(-1)?.race[0];
    // Anna finishes each race at once (the race ends when every person finished)
    const race = () => {
      for (let i = 0; i < 5 * 60 && phase() !== Phase.RESULT; i++) {
        now += 200;
        anna.say({ type: MsgType.STATE, state: state(phase() === Phase.RACE ? 1e5 : 0) });
        rooms.tick();
      }
      expect(phase()).toBe(Phase.RESULT);
    };
    // the page keeps sending (5 a second) on the result screen too
    const wait = (s: number) => { for (let i = 0; i < s * 5; i++) { now += 200; anna.say({ type: MsgType.STATE, state: state(0) }); rooms.tick(); } };

    for (let r = 0; r < CUPS[1]!.tracks.length; r++) {
      race();
      const types = anna.got.map((m) => m.type);
      expect(types.lastIndexOf(MsgType.CUP)).toBe(types.lastIndexOf(MsgType.RESULT) - 1);
      const cup = anna.of(MsgType.CUP).at(-1)!;
      expect(cup).toMatchObject({ round: r + 1, races: 4, over: r === 3 });
      expect(cup.standings[0]).toEqual([1, CUP.points[0]! * (r + 1)]);
      // the result stays (no new warm-up) until the next track
      wait(CUP.resultS + CUP.standingsS - 1);
      expect(phase()).toBe(Phase.RESULT);
      wait(2);
      const tracks = anna.of(MsgType.TRACK).map((m) => m.route);
      if (r < 3) {
        expect(tracks.at(-1)).toBe(CUPS[1]!.tracks[r + 1]);
        expect(rooms.list()[0]!.route).toBe(CUPS[1]!.tracks[r + 1]);
        expect(phase()).toBe(Phase.WARMUP);
        // the new race has its own track: laps and lap length from it
        expect(anna.of(MsgType.RACE).at(-1)!.race[3]).toBe(trackOf(CUPS[1]!.tracks[r + 1]!)!.crit!.laps);
      } else {
        expect(tracks.slice(-2)).toEqual([0, CUPS[1]!.tracks[0]]);
      }
    }
  });
});

describe('seats and points in a cup room', () => {
  /** Anna and Ben in a cup; the first race is over (Anna won), the result is up. */
  function cup() {
    let now = 0;
    const rooms = new Rooms({ now: () => now });
    const join = (name: string, resume = false) => {
      const c = new FakeConn();
      rooms.attach(c);
      c.say({ type: MsgType.JOIN, code: 'CUPAA', route: 4, jersey: 0, public: true, cup: true, name, resume });
      return c;
    };
    const room = () => rooms.rooms.get('CUPAA')!;
    const here = new Map([['ANNA', join('ANNA')], ['BEN', join('BEN')]]);
    const run = (s: number) => {
      for (let i = 0; i < s * 5; i++) {
        now += 200;
        const racing = room()?.crit!.race.phase === Phase.RACE;
        for (const [name, c] of here) c.say({ type: MsgType.STATE, state: state(!racing ? 0 : name === 'ANNA' ? 1e5 : 9e4) });
        rooms.tick();
      }
    };
    for (let i = 0; i < 300 && room().crit!.race.phase !== Phase.RESULT; i++) run(0.2);
    const points = (c: FakeConn, id: number) => c.of(MsgType.CUP).at(-1)!.standings.find(([i]) => i === id)?.[1];
    return { rooms, room, join, here, run, points };
  }
  const drop = (c: FakeConn) => { c.emit('close'); };

  it('a dropped connection between the races keeps the cup: same seat, the new track, no head start', () => {
    const t = cup();
    const anna = t.here.get('ANNA')!;
    expect(anna.of(MsgType.CUP)).toHaveLength(1);
    // both drop: the room waits for them
    for (const c of t.here.values()) drop(c);
    t.here.clear();
    t.run(CUP.resultS + CUP.standingsS + 1);
    expect(t.room().crit!.race.trackNo).toBe(CUPS[1]!.tracks[1]);
    const back = t.join('ANNA', true);
    expect(back.of(MsgType.WELCOME)[0]).toMatchObject({ id: 1, route: CUPS[1]!.tracks[1] });
    expect(back.of(MsgType.TRACK).map((m) => m.route)).toEqual([CUPS[1]!.tracks[1]]);
    t.here.set('ANNA', back);
    for (let i = 0; i < 300 && t.room().crit!.race.phase !== Phase.RACE; i++) t.run(0.2);
    expect(t.room().crit!.race.riders.get(2)!.m).toBe(0); // Ben, still away, stands on the line
    for (let i = 0; i < 300 && !back.of(MsgType.CUP).length; i++) t.run(0.2);
    expect(back.of(MsgType.CUP)[0]!.round).toBe(2);
    expect(t.points(back, 1)).toBeGreaterThan(CUP.points[0]!); // both races count
  });

  it('a page reloaded between the races takes its seat again', () => {
    const t = cup();
    drop(t.here.get('BEN')!);
    t.here.delete('BEN');
    t.run(1);
    expect(t.join('BEN').of(MsgType.WELCOME)[0]!.id).toBe(2);
    expect(t.room().riders.size).toBe(2);
  });

  it('a newcomer does not get the points of somebody who left; who comes back does', () => {
    const t = cup();
    const ben = t.here.get('BEN')!;
    ben.say({ type: MsgType.LEAVE });
    t.here.delete('BEN');
    expect(t.join('CARL').of(MsgType.WELCOME)[0]!.id).toBe(3);
    expect(t.join('BEN').of(MsgType.WELCOME)[0]!.id).toBe(2);
  });
});

describe('cup race rooms on the host', () => {
  it('shows the result with points, then the standings, and hands the next track to the cart', async () => {
    const rooms = new Rooms();
    const clock = { now: 0 };
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    const host = new Host(gpio, createMockBluetooth(), {
      mock: true, now: () => clock.now,
      group: { transport: loopbackTransport(rooms), name: () => 'Anna', lobby: async () => rooms.list(), invite: null },
    });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const got: Message[] = [];
    let phase = 0;
    let m = 0;
    const frames = async (n: number) => {
      for (let i = 0; i < n; i++) {
        clock.now += 100;
        for (const msg of cart.poll()) { got.push(msg); if (msg.type === H2C.RACE) phase = msg.payload[0]!; }
        host.tick(clock.now);
        rooms.tick(clock.now);
        // the cart: on the line in the countdown, past the finish once racing
        m = phase === Phase.RACE ? 1e5 : 0;
        const raw = Math.round((m / 1000) * 65536);
        for (let k = 0; k < 4; k++) gpio[PIN.DISTANCE + k] = (raw >>> (8 * k)) & 0xff;
        for (let k = 0; k < 4; k++) await Promise.resolve();
      }
    };
    const panel = () => String.fromCharCode(...got.filter((g) => g.type === H2C.PANEL).at(-1)!.payload.slice(1)).split('\n');
    gpio[PIN.SCENE] = Scene.RIDING;
    writeU16(gpio, PIN.RIDER_POWER, 250);
    // NEW CUP RACE: public (1) + cup (8)
    cart.send(C2H.ROOM, [RoomAction.JOIN, 4, 9, 0, ...[...'CUPBB'].map((c) => c.charCodeAt(0))]);
    for (let i = 0; i < 60 * 10 && phase !== Phase.RESULT; i++) await frames(1);
    expect(phase).toBe(Phase.RESULT);
    await frames(20);
    const result = panel();
    expect(result[0]).toBe('race 1/4');
    // the race's points: place, help and effort (the standings' growth)
    expect(result[1]).toMatch(/^\*1\. you \+\d+$/);
    expect(Number(result[1]!.split('+')[1])).toBeGreaterThanOrEqual(CUP.points[0]!);
    await frames(CUP.resultS * 10);
    expect(panel()[0]).toBe('cup 1/4');
    // place points and the effort bonus (the test rides hard)
    expect(panel()[1]).toMatch(/^\*1\. you \d+$/);
    expect(Number(panel()[1]!.split(' ').at(-1))).toBeGreaterThanOrEqual(CUP.points[0]!);
    await frames(CUP.standingsS * 10 + 20);
    expect(got.filter((g) => g.type === H2C.TRACK).map((g) => g.payload[0])).toEqual([CUPS[1]!.tracks[1]]);
    expect(phase).toBe(Phase.WARMUP);
  });
});
