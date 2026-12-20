import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorCode, MsgType, decode, encode, type NetMessage, type RiderState } from '../server/protocol.mjs';
import { FAR_EVERY_MS, Rooms } from '../server/rooms.mjs';
import { createServer } from '../server/zwoft-api.mjs';

const state = (distanceM: number, powerW = 200): RiderState => ({ distanceM, speedKmh: 33, powerW, heartRate: 140, cadenceRpm: 90, wattsPerKg: 2.7, flags: 0 });

/** In-memory connection for Rooms unit tests. */
class FakeConn extends EventEmitter {
  got: NetMessage[] = [];
  closed = false;
  send(b: Uint8Array) { this.got.push(decode(b)!); }
  close() { this.closed = true; this.emit('close'); }
  say(m: NetMessage) { this.emit('message', encode(m)); }
  of(type: number) { return this.got.filter((m) => m.type === type); }
}

describe('Rooms (relay and interest management)', () => {
  it('relays near riders every time and far riders once a second', () => {
    let now = 0;
    const rooms = new Rooms({ now: () => now });
    const [a, b, c] = [new FakeConn(), new FakeConn(), new FakeConn()];
    for (const [conn, name] of [[a, 'ANNA'], [b, 'BEN'], [c, 'CARLA']] as const) {
      rooms.attach(conn);
      conn.say({ type: MsgType.JOIN, code: 'K7F2Q', route: 2, jersey: 3, public: true, name });
    }
    expect(a.of(MsgType.WELCOME)[0]).toMatchObject({ id: 1, route: 2, code: 'K7F2Q' });
    expect(c.of(MsgType.PEER).map((m) => (m as { name: string }).name)).toEqual(['ANNA', 'BEN']);
    b.say({ type: MsgType.STATE, state: state(5000) }); // B is far ahead
    c.say({ type: MsgType.STATE, state: state(1020) });
    a.got = []; b.got = []; c.got = [];
    for (let i = 0; i < 10; i++) { now += 200; a.say({ type: MsgType.STATE, state: state(1000 + i) }); }
    expect(c.of(MsgType.PEER_STATE)).toHaveLength(10); // C is 20 m away: 5 Hz
    expect(b.of(MsgType.PEER_STATE)).toHaveLength(2000 / FAR_EVERY_MS); // B is 4 km away: 1 Hz
    a.say({ type: MsgType.LEAVE }); // leaving on purpose (a bare drop rides on: resume.test.ts)
    a.close();
    expect(b.of(MsgType.GONE)).toEqual([{ type: MsgType.GONE, id: 1 }]);
    expect(rooms.list()).toEqual([{ code: 'K7F2Q', route: 2, riders: 2 }]);
    for (const conn of [b, c]) { conn.say({ type: MsgType.LEAVE }); conn.close(); }
    expect(rooms.list()).toEqual([]);
  });

  it('gives a newcomer the room route, everybody known and their last state', () => {
    const rooms = new Rooms();
    const a = new FakeConn();
    rooms.attach(a);
    a.say({ type: MsgType.JOIN, code: 'ABCDE', route: 4, jersey: 1, public: false, name: 'ANNA' });
    a.say({ type: MsgType.STATE, state: state(777) });
    const b = new FakeConn();
    rooms.attach(b);
    b.say({ type: MsgType.JOIN, code: 'ABCDE', route: 1, jersey: 2, public: true, name: 'BEN' });
    expect(b.of(MsgType.WELCOME)[0]).toMatchObject({ id: 2, route: 4 });
    expect(b.of(MsgType.PEER_STATE)[0]).toMatchObject({ id: 1, state: { distanceM: 777 } });
    expect(rooms.list()).toEqual([]); // private
    expect(rooms.info('ABCDE')?.names).toEqual(['ANNA', 'BEN']);
  });

  it('rejects bad codes, other versions and full rooms', () => {
    const rooms = new Rooms({ maxRiders: 1 });
    const [a, b, c, d] = [new FakeConn(), new FakeConn(), new FakeConn(), new FakeConn()];
    [a, b, c, d].forEach((x) => rooms.attach(x));
    a.say({ type: MsgType.JOIN, code: 'OOOOO', route: 1, jersey: 1, public: true, name: 'X' }); // O is not in the alphabet
    expect(a.of(MsgType.ERROR)).toEqual([{ type: MsgType.ERROR, code: ErrorCode.BAD }]);
    b.say({ type: MsgType.JOIN, version: 99, code: 'ABCDE', route: 1, jersey: 1, public: true, name: 'X' });
    expect(b.of(MsgType.ERROR)[0]).toMatchObject({ code: ErrorCode.VERSION });
    expect(b.closed).toBe(true);
    c.say({ type: MsgType.JOIN, code: 'ABCDE', route: 1, jersey: 1, public: true, name: 'X' });
    d.say({ type: MsgType.JOIN, code: 'ABCDE', route: 1, jersey: 1, public: true, name: 'Y' });
    expect(d.of(MsgType.ERROR)[0]).toMatchObject({ code: ErrorCode.FULL });
  });
});

describe('zwoft-api rooms over WebSocket', () => {
  let api: ReturnType<typeof createServer>;
  let base = '';
  beforeAll(async () => {
    api = createServer({
      port: 0, publicUrl: 'https://andor.uber.space/zwoft-api', siteUrl: 'https://www.duees.de/zwoft/', clientId: '', clientSecret: '',
      stravaBase: 'http://127.0.0.1:1', allowedOrigins: ['https://www.duees.de'],
    });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    base = `127.0.0.1:${(api.address() as AddressInfo).port}`;
  });
  afterAll(() => api.close());

  async function client(name: string) {
    const ws = new WebSocket(`ws://${base}/rooms/ws`);
    ws.binaryType = 'arraybuffer';
    const got: NetMessage[] = [];
    ws.onmessage = (e) => got.push(decode(new Uint8Array(e.data as ArrayBuffer))!);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    ws.send(encode({ type: MsgType.JOIN, code: 'K7F2Q', route: 3, jersey: 5, public: true, name }));
    return { ws, got };
  }
  const until = async (fn: () => boolean) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 10)); expect(fn()).toBe(true); };

  it('two riders see each other, their states and their leaving', async () => {
    const a = await client('Anna');
    await until(() => a.got.some((m) => m.type === MsgType.WELCOME));
    const b = await client('Ben');
    await until(() => a.got.some((m) => m.type === MsgType.PEER));
    expect(a.got.find((m) => m.type === MsgType.PEER)).toMatchObject({ id: 2, name: 'BEN', jersey: 5 });
    b.ws.send(encode({ type: MsgType.STATE, state: state(1234.5, 310) }));
    await until(() => a.got.some((m) => m.type === MsgType.PEER_STATE));
    expect(a.got.find((m) => m.type === MsgType.PEER_STATE)).toMatchObject({ id: 2, state: { distanceM: 1234.5, powerW: 310 } });

    const lobby = await (await fetch(`http://${base}/rooms`)).json();
    expect(lobby).toEqual([{ code: 'K7F2Q', route: 3, riders: 2 }]);
    const page = await (await fetch(`http://${base}/r/k7f2q`)).text();
    expect(page).toContain('og:title" content="Ride with me on Zwoft · room K7F2Q"');
    expect(page).toContain('ANNA, BEN riding now');
    expect(page).toContain('https://www.duees.de/zwoft/#K7F2Q');

    b.ws.send(encode({ type: MsgType.LEAVE }));
    b.ws.close();
    await until(() => a.got.some((m) => m.type === MsgType.GONE));
    a.ws.send(encode({ type: MsgType.LEAVE }));
    a.ws.close();
    await until(() => api.rooms.list().length === 0);
  });

  it('refuses WebSockets from other sites', async () => {
    const status = await new Promise<number>((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: Number(base.split(':')[1]), path: '/rooms/ws', headers: {
        connection: 'Upgrade', upgrade: 'websocket', origin: 'https://evil.example', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      } });
      req.on('response', (r) => resolve(r.statusCode ?? 0));
      req.on('upgrade', () => resolve(101));
      req.end();
    });
    expect(status).toBe(403);
  });
});
