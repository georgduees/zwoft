import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { CRIT, Phase } from '../server/crit.mjs';
import { CRIT_ROUTE } from '../server/crit-bots.mjs';
import { MsgType, decode, encode, type NetMessage, type RiderState } from '../server/protocol.mjs';
import { AWAY_S, Rooms, SILENT_MS } from '../server/rooms.mjs';
import { CONNECT_MS, RETRY_MS, RoomClient, SILENT_MS as CLIENT_SILENT_MS } from '../src/net/room-client';
import type { Transport } from '../src/net/transport';

class FakeConn extends EventEmitter {
  got: NetMessage[] = [];
  send(b: Uint8Array) { this.got.push(decode(b)!); }
  close() { this.emit('close'); }
  say(m: NetMessage) { this.emit('message', encode(m)); }
  of<T extends NetMessage['type']>(type: T) { return this.got.filter((m) => m.type === type) as Extract<NetMessage, { type: T }>[]; }
}
const state = (distanceM: number, speedKmh = 36): RiderState => ({ distanceM, speedKmh, powerW: 250, heartRate: 150, cadenceRpm: 90, wattsPerKg: 3.3, flags: 0 });

/** A race room with Anna and Ben, already racing (`racedS` seconds at 10 m/s). */
function racing(racedS = 10) {
  let now = 0;
  const rooms = new Rooms({ now: () => now });
  const join = (name: string, resume = false) => {
    const c = new FakeConn();
    rooms.attach(c);
    c.say({ type: MsgType.JOIN, code: 'RSUME', route: CRIT_ROUTE, jersey: 2, public: false, name, resume });
    return c;
  };
  const anna = join('ANNA');
  let ben = join('BEN');
  const m = { anna: 0, ben: 0 };
  const run = (s: number, benRides = true) => {
    for (let i = 0; i < s * 5; i++) {
      now += 200;
      const race = [...rooms.rooms.values()][0]?.crit?.race;
      if (race?.phase === Phase.RACE) { m.anna += 2; if (benRides) m.ben += 2; }
      anna.say({ type: MsgType.STATE, state: state(m.anna) });
      if (benRides) ben.say({ type: MsgType.STATE, state: state(m.ben) });
      rooms.tick();
    }
  };
  run(CRIT.warmupS + CRIT.countdownS + racedS);
  const race = () => [...rooms.rooms.values()][0]!.crit!.race;
  expect(race().phase).toBe(Phase.RACE);
  const benId = anna.of(MsgType.PEER).find((p) => p.name === 'BEN')!.id;
  return { rooms, anna, get ben() { return ben; }, set ben(c) { ben = c; }, join, run, race, benId, m };
}

describe('a dropped connection in a race', () => {
  it('keeps the rider racing (at the last speed) and gives the seat back on RESUME', () => {
    const r = racing();
    const before = r.race().riders.get(r.benId)!.m;
    r.ben.close();
    r.run(10, false);
    // nobody saw Ben go; he rode on at 36 km/h
    expect(r.anna.of(MsgType.GONE).filter((g) => g.id === r.benId)).toEqual([]);
    expect(r.race().riders.get(r.benId)!.racing).toBe(true);
    expect(r.race().riders.get(r.benId)!.m).toBeGreaterThan(before + 80);
    // the same page reconnects: same id, the race goes on
    r.ben = r.join('BEN', true);
    expect(r.ben.of(MsgType.WELCOME)[0]!.id).toBe(r.benId);
    expect(r.ben.of(MsgType.PEER).map((p) => p.name)).toContain('ANNA');
    expect(r.ben.of(MsgType.RULES)).toHaveLength(1);
    r.m.ben = r.race().riders.get(r.benId)!.m + 5;
    r.run(2);
    expect(r.race().riders.get(r.benId)!.racing).toBe(true);
    expect(r.ben.of(MsgType.RACE).at(-1)!.race[0]).toBe(Phase.RACE);
    expect(r.anna.of(MsgType.PEER).filter((p) => p.name === 'BEN')).toHaveLength(1); // no second Ben
  });

  it('lets the rider go after AWAY_S without a return', () => {
    const r = racing();
    r.ben.close();
    r.run(AWAY_S - 2, false);
    expect(r.anna.of(MsgType.GONE).filter((g) => g.id === r.benId)).toEqual([]);
    r.run(4, false);
    expect(r.anna.of(MsgType.GONE).filter((g) => g.id === r.benId)).toHaveLength(1);
    expect(r.race().riders.has(r.benId)).toBe(false);
  });

  it('outside a race, or without RESUME, is a plain leave and a new join', () => {
    let now = 0;
    const rooms = new Rooms({ now: () => now });
    const join = (name: string, resume = false) => {
      const c = new FakeConn();
      rooms.attach(c);
      c.say({ type: MsgType.JOIN, code: 'WARMS', route: CRIT_ROUTE, jersey: 2, public: false, name, resume });
      return c;
    };
    const anna = join('ANNA');
    const ben = join('BEN');
    const benId = ben.of(MsgType.WELCOME)[0]!.id;
    ben.close(); // in the warm-up
    now += 200;
    rooms.tick();
    expect(anna.of(MsgType.GONE).map((g) => g.id)).toContain(benId);
    // RESUME with no seat to resume: just a join
    const again = join('BEN', true);
    expect(again.of(MsgType.WELCOME)).toHaveLength(1);
  });
});

describe('a dropped connection on a group ride', () => {
  it('keeps the rider riding on and gives the seat back on RESUME; lets them go after AWAY_S', () => {
    let now = 0;
    const rooms = new Rooms({ now: () => now });
    const join = (name: string, resume = false) => {
      const c = new FakeConn();
      rooms.attach(c);
      c.say({ type: MsgType.JOIN, code: 'K7F2Q', route: 1, jersey: 3, public: false, name, resume });
      return c;
    };
    const anna = join('ANNA');
    const run = (s: number) => { for (let i = 0; i < s * 5; i++) { now += 200; anna.say({ type: MsgType.STATE, state: state(100) }); rooms.tick(); } };
    let ben = join('BEN');
    const benId = ben.of(MsgType.WELCOME)[0]!.id;
    anna.say({ type: MsgType.STATE, state: state(100) });
    ben.say({ type: MsgType.STATE, state: state(100) });
    ben.close();
    run(10);
    expect(anna.of(MsgType.GONE)).toEqual([]);
    const seen = anna.of(MsgType.PEER_STATE).filter((p) => p.id === benId).at(-1)!;
    expect(seen.state.distanceM).toBeGreaterThan(190); // rode on at 36 km/h
    ben = join('BEN', true);
    expect(ben.of(MsgType.WELCOME)[0]!.id).toBe(benId);
    expect(anna.of(MsgType.PEER).filter((p) => p.name === 'BEN')).toHaveLength(1);
    // gone for good: GONE after AWAY_S
    ben.close();
    run(AWAY_S + 1);
    expect(anna.of(MsgType.GONE).map((g) => g.id)).toEqual([benId]);
  });
});

describe('the room client', () => {
  it('asks for its seat back when it reconnects, not on its first join', async () => {
    const joins: NetMessage[] = [];
    const transports: Transport[] = [];
    const factory = () => {
      const t: Transport = {
        send: (b) => { const m = decode(b); if (m?.type === MsgType.JOIN) joins.push(m); },
        close: () => t.onclose(),
        onopen: () => {}, onmessage: () => {}, onclose: () => {},
      };
      transports.push(t);
      queueMicrotask(() => t.onopen());
      return t;
    };
    const client = new RoomClient(factory, {});
    client.join({ code: 'RSUME', route: 4, name: 'BEN', jersey: 2, public: false });
    await Promise.resolve();
    expect(joins[0]).toMatchObject({ resume: false });
    transports[0]!.onmessage(encode({ type: MsgType.WELCOME, id: 3, route: 4, code: 'RSUME' }));
    transports[0]!.close();
    await new Promise((res) => setTimeout(res, 1100)); // RETRY_MS[0]
    expect(joins[1]).toMatchObject({ code: 'RSUME', resume: true });
    client.leave();
  });
});

describe('a connection that dies without a close', () => {
  it('is closed by the server after SILENT_MS and the rider rides on (away)', () => {
    const r = racing();
    r.run(SILENT_MS / 1000 + 1, false); // Ben's page says nothing any more
    expect(r.anna.of(MsgType.GONE).filter((g) => g.id === r.benId)).toEqual([]);
    const ben = [...r.rooms.rooms.values()][0]!.riders.get(r.benId) as unknown as { away: unknown };
    expect(ben.away).toBeTruthy();
  });

  it('lets the page take its seat back before the server noticed', () => {
    const r = racing();
    r.run(2, false); // silent for 2 s: not yet closed by the server
    r.ben = r.join('BEN', true);
    expect(r.ben.of(MsgType.WELCOME)[0]!.id).toBe(r.benId);
    expect(r.anna.of(MsgType.GONE)).toEqual([]);
    expect(r.anna.of(MsgType.PEER).filter((p) => p.name === 'BEN')).toHaveLength(1);
  });

  it('is noticed by the page in a race room: it reconnects and resumes', async () => {
    let clock = 0;
    const transports: Transport[] = [];
    const joins: NetMessage[] = [];
    const factory = () => {
      const t: Transport = {
        send: (b) => { const m = decode(b); if (m?.type === MsgType.JOIN) joins.push(m); },
        close: () => {},
        onopen: () => {}, onmessage: () => {}, onclose: () => {},
      };
      transports.push(t);
      queueMicrotask(() => t.onopen());
      return t;
    };
    const client = new RoomClient(factory, {}, () => clock);
    client.join({ code: 'RSUME', route: 4, name: 'BEN', jersey: 2, public: false });
    await Promise.resolve();
    transports[0]!.onmessage(encode({ type: MsgType.WELCOME, id: 3, route: 4, code: 'RSUME' }));
    transports[0]!.onmessage(encode({ type: MsgType.RACE, race: [3, 0, 1, 3, 1, 2, 0, 0] }));
    const s = state(10);
    clock = CLIENT_SILENT_MS - 100;
    client.sendState(s);
    expect(transports).toHaveLength(1);
    clock = CLIENT_SILENT_MS + 100;
    client.sendState(s); // nothing heard for too long: the connection is given up
    await new Promise((res) => setTimeout(res, 1100));
    expect(transports).toHaveLength(2);
    expect(joins[1]).toMatchObject({ resume: true });
    client.leave();
  });

  it('gives up on a connection that never opens and tries again, until it is in or leaves', async () => {
    vi.useFakeTimers();
    try {
      const transports: Transport[] = [];
      const client = new RoomClient(() => {
        const t: Transport = { send: () => {}, close: () => {}, onopen: () => {}, onmessage: () => {}, onclose: () => {} };
        transports.push(t);
        return t;
      });
      client.join({ code: 'RSUME', route: 4, name: 'BEN', jersey: 2, public: false });
      await vi.advanceTimersByTimeAsync(CONNECT_MS + RETRY_MS[0]! + 10);
      expect(transports).toHaveLength(2);
      transports[1]!.onmessage(encode({ type: MsgType.WELCOME, id: 3, route: 4, code: 'RSUME' }));
      await vi.advanceTimersByTimeAsync(CONNECT_MS * 5);
      expect(transports).toHaveLength(2);
      client.leave();
      client.join({ code: 'OTHER', route: 4, name: 'BEN', jersey: 2, public: false });
      client.leave();
      await vi.advanceTimersByTimeAsync(CONNECT_MS * 5);
      expect(transports).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
