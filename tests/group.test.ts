import { describe, expect, it } from 'vitest';
import { Rooms } from '../server/rooms.mjs';
import { C2H, CartId, GPIO_SIZE, H2C, HostFlag, NetStatus, PIN, RIDER_BYTES, RoomAction, Scene } from '../src/bridge/layout';
import { readS16, writeU16 } from '../src/bridge/live';
import { Mailbox, decodeText, type Message } from '../src/bridge/mailbox';
import { createMockBluetooth } from '../src/ble/mock';
import { readDistanceM } from '../src/host/group';
import { Host } from '../src/host/host';
import { loopbackTransport } from '../src/net/transport';

const code = [...'K7F2Q'].map((c) => c.charCodeAt(0));

/** The cart writes its distance as 16.16 fixed point km. */
function setDistance(gpio: number[], meters: number) {
  const raw = Math.round((meters / 1000) * 65536);
  for (let i = 0; i < 4; i++) gpio[PIN.DISTANCE + i] = (raw >>> (8 * i)) & 0xff;
}

function rider(rooms: Rooms, name: string, clock: { now: number }, invite: string | null = null) {
  const gpio = new Array<number>(GPIO_SIZE).fill(0);
  const host = new Host(gpio, createMockBluetooth(), {
    mock: true, now: () => clock.now,
    group: { transport: loopbackTransport(rooms), name: () => name, lobby: async () => rooms.list(), invite },
  });
  const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
  host.start();
  const got: Message[] = [];
  return { gpio, host, cart, got, of: (type: number) => got.filter((m) => m.type === type) };
}

describe('group ride on the host', () => {
  it('two riders join, see each other in the rider slots and the follower drafts', async () => {
    const rooms = new Rooms();
    const clock = { now: 0 };
    const a = rider(rooms, 'Anna', clock);
    const b = rider(rooms, 'Ben', clock);
    const frames = async (n: number) => {
      for (let i = 0; i < n; i++) {
        clock.now += 16;
        for (const r of [a, b]) { r.got.push(...r.cart.poll()); r.host.tick(clock.now); }
        for (let k = 0; k < 4; k++) await Promise.resolve();
      }
    };
    a.cart.send(C2H.ROOM, [RoomAction.JOIN, 2, 1, 3, ...code]);
    await frames(10);
    b.cart.send(C2H.ROOM, [RoomAction.JOIN, 1, 1, 5, ...code]);
    for (const [r, m] of [[a, 100], [b, 98]] as const) {
      r.gpio[PIN.SCENE] = Scene.RIDING;
      writeU16(r.gpio, PIN.RIDER_POWER, 200);
      setDistance(r.gpio, m);
    }
    await frames(40);

    const joined = b.of(H2C.ROOM).at(-1)!.payload;
    expect(joined.slice(0, 3)).toEqual([NetStatus.JOINED, 2, 2]); // room route 2 from Anna, id 2
    expect(decodeText(joined.slice(3)).toUpperCase()).toBe('K7F2Q');
    expect(b.of(H2C.RIDER)[0]?.payload.slice(0, 2)).toEqual([1, 3]);
    expect(decodeText(b.of(H2C.RIDER)[0]!.payload.slice(2)).toUpperCase()).toBe('ANNA');
    expect(a.gpio[PIN.NET]).toBe(NetStatus.JOINED);
    expect(a.gpio[PIN.PEERS]).toBe(1);

    // Ben sees Anna ~2 m ahead and rides in her slipstream
    expect(b.gpio[PIN.RIDERS]).toBe(1);
    expect(readS16(b.gpio, PIN.RIDERS + 2) / 10).toBeCloseTo(2 + 0, 0);
    expect(b.host.group!.draft).toBeGreaterThan(0.15);
    expect(b.gpio[PIN.FLAGS]! & HostFlag.DRAFT).toBeTruthy();
    expect(a.host.group!.draft).toBe(0);
    expect(readS16(a.gpio, PIN.RIDERS + 2) / 10).toBeLessThan(-1);
    expect(a.gpio[PIN.RIDERS + RIDER_BYTES]).toBe(0); // second slot empty

    // lobby
    a.cart.send(C2H.ROOM, [RoomAction.LOBBY]);
    await frames(6);
    const lobby = a.of(H2C.LOBBY).at(-1)!.payload;
    expect(lobby.slice(0, 3)).toEqual([1, 2, 2]);
    expect(decodeText(lobby.slice(3, 9)).toUpperCase()).toBe('K7F2Q ');

    // Ben finishes: the summary cart's hello ends his group ride
    b.cart.send(C2H.HELLO, [CartId.SUMMARY]);
    await frames(10);
    expect(decodeText(a.of(H2C.TOAST).at(-1)!.payload).toUpperCase()).toBe('BEN LEFT');
    expect(a.gpio[PIN.PEERS]).toBe(0);
    expect(a.gpio[PIN.RIDERS]).toBe(0);
  });

  it('offers the room from the page link to the menu cart', async () => {
    const c = rider(new Rooms(), 'Cleo', { now: 0 }, 'ABCDE');
    c.cart.send(C2H.HELLO, [CartId.MENU]);
    for (let i = 0; i < 6; i++) { c.got.push(...c.cart.poll()); c.host.tick(i * 16); }
    const invite = c.of(H2C.ROOM)[0]!.payload;
    expect(invite[0]).toBe(NetStatus.INVITE);
    expect(decodeText(invite.slice(3)).toUpperCase()).toBe('ABCDE');
  });

  it('reads the cart distance as 16.16 fixed point km', () => {
    const g = new Array<number>(GPIO_SIZE).fill(0);
    setDistance(g, 12345.6);
    expect(readDistanceM(g)).toBeCloseTo(12345.6, 0);
  });
});
