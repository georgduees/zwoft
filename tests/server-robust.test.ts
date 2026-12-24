import http from 'node:http';
import net, { type AddressInfo, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MsgType, decode, encode, type NetMessage } from '../server/protocol.mjs';
import { createServer } from '../server/zwoft-api.mjs';

// What anybody on the internet can send to the public service: none of it
// may end the process (all rooms with it) or hold up the others.

let strava: http.Server;
let api: ReturnType<typeof createServer>;
let port = 0;
let stravaGot = 0;
const sockets: Socket[] = [];

beforeEach(async () => {
  strava = http.createServer((req) => { stravaGot++; req.resume(); }); // never answers
  stravaGot = 0;
  await new Promise<void>((r) => strava.listen(0, '127.0.0.1', r));
  api = createServer({ port: 0, publicUrl: 'http://x', clientId: '1', clientSecret: 's', stravaBase: `http://127.0.0.1:${(strava.address() as AddressInfo).port}`, allowedOrigins: [], eventsFile: '', resultsFile: '', maxBodies: 1_000_000 });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  port = (api.address() as AddressInfo).port;
});
afterEach(() => {
  for (const s of sockets.splice(0)) s.destroy();
  for (const s of [api, strava]) { s.close(); s.closeAllConnections(); }
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean) => { for (let i = 0; i < 300 && !fn(); i++) await wait(10); expect(fn()).toBe(true); };
const open = () => new Promise<Socket>((resolve) => {
  const s = net.connect(port, '127.0.0.1', () => resolve(s));
  s.on('error', () => {});
  sockets.push(s);
});
const upgrade = (path: string) => `GET ${path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n`;
/** A masked client frame (mask 0). */
const frame = (payload: Uint8Array, head = 0x82) => Buffer.concat([Buffer.from([head, 0x80 | payload.length, 0, 0, 0, 0]), payload]);
const join = (code: string, version?: number) => encode({ type: MsgType.JOIN, version, code, route: 1, jersey: 0, public: true, name: 'A' });
/** A raw room connection: what it got, and whether the server closed it. */
async function connect() {
  const s = await open();
  const c = { s, closed: false, bytes: Buffer.alloc(0), get got() {
    const out: NetMessage[] = [];
    for (let at = 0; at + 2 <= c.bytes.length; at += 2 + (c.bytes[at + 1] ?? 0)) if (c.bytes[at] === 0x82) out.push(decode(c.bytes.subarray(at + 2, at + 2 + c.bytes[at + 1]!))!);
    return out;
  } };
  s.write(upgrade('/rooms/ws'));
  await new Promise((r) => s.once('data', r));
  s.on('data', (d: Buffer) => { c.bytes = Buffer.concat([c.bytes, d]); });
  s.on('close', () => { c.closed = true; });
  return c;
}
const alive = async () => expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);

describe('the public service survives', () => {
  it('a request whose path is no URL, as page and as WebSocket', async () => {
    const page = await open();
    let answer = '';
    page.on('data', (d) => { answer += String(d); });
    page.write('GET // HTTP/1.1\r\nHost: x\r\n\r\n');
    await until(() => answer.startsWith('HTTP/1.1 400'));
    const ws = await open();
    let refused = '';
    ws.on('data', (d) => { refused += String(d); });
    ws.write(upgrade('//'));
    await until(() => refused.startsWith('HTTP/1.1 403'));
    await alive();
  });

  it('a refused WebSocket that resets its connection', async () => {
    for (let i = 0; i < 100; i++) { const s = await open(); s.write(upgrade('/nope')); s.resetAndDestroy(); }
    await wait(100);
    await alive();
  });

  it('a flood of empty fragments: the connection is cut, the others are served', async () => {
    const c = await connect();
    c.s.write(Buffer.concat(Array(20_000).fill(frame(new Uint8Array(0), 0x00))));
    const before = Date.now();
    await alive();
    expect(Date.now() - before).toBeLessThan(1000);
    await until(() => c.closed);
  });

  it('a message after the one that closed the connection: no ghost rider in a room', async () => {
    const c = await connect();
    c.s.write(Buffer.concat([frame(join('GHST2', 99)), frame(join('GHST2'))]));
    await until(() => c.closed);
    expect(api.rooms.list()).toEqual([]);
  });

  it('a rider who does not read: cut off before the backlog fills the memory', async () => {
    const slow = await connect();
    slow.s.write(frame(join('SKWAA')));
    await until(() => slow.got.some((m) => m.type === MsgType.WELCOME));
    slow.s.pause();
    const room = api.rooms.rooms.get('SKWAA')!;
    const { conn } = room.riders.get(1) as { conn: { send(b: Uint8Array): void; open: boolean; socket: Socket } };
    const bytes = new Uint8Array(1000);
    // the kernel takes a few MB first
    for (let i = 0; i < 20_000 && conn.open; i++) { conn.send(bytes); if (i % 100 === 0) await wait(0); }
    expect(conn.open).toBe(false);
    expect(conn.socket.destroyed).toBe(true);
  });

  it('many uploads at once: refused beyond the memory set aside for them', async () => {
    const upload = () => fetch(`http://127.0.0.1:${port}/strava/upload`, { method: 'POST', body: new Uint8Array(400_000), headers: { authorization: 'Bearer x' } }).then((r) => r.status, () => 0);
    const held = [upload(), upload()]; // Strava does not answer: they stay in memory
    await until(() => stravaGot === 2);
    // the third is over the limit: its connection is cut (0) or it is told so
    expect([0, 503]).toContain(await upload());
    expect(stravaGot).toBe(2);
    strava.closeAllConnections(); // the first two fail, and their memory is free again
    expect(await Promise.all(held)).toEqual([500, 500]);
    void upload();
    await until(() => stravaGot === 3);
  });
});

describe('messages to a rider', () => {
  it('go out together, in order, and before a close', async () => {
    const c = await connect();
    let chunks = 0;
    c.s.on('data', () => { chunks++; });
    c.s.write(frame(join('BATCH')));
    await until(() => c.got.some((m) => m.type === MsgType.WELCOME));
    const { conn } = api.rooms.rooms.get('BATCH')!.riders.get(1) as { conn: { send(b: Uint8Array): void; close(): void } };
    chunks = 0;
    for (let id = 1; id <= 100; id++) conn.send(encode({ type: MsgType.GONE, id }));
    conn.close();
    await until(() => c.closed);
    expect(c.got.flatMap((m) => (m.type === MsgType.GONE ? [m.id] : []))).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(chunks).toBeLessThan(5);
  });
});
