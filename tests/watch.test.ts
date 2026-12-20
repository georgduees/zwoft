import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { CRIT, Phase } from '../server/crit.mjs';
import { CRIT_ROUTE } from '../server/crit-bots.mjs';
import { ErrorCode, MsgType, decode, encode, type NetMessage, type RiderState } from '../server/protocol.mjs';
import { Rooms } from '../server/rooms.mjs';

class FakeConn extends EventEmitter {
  got: NetMessage[] = [];
  send(b: Uint8Array) { this.got.push(decode(b)!); }
  close() { this.emit('close'); }
  say(m: NetMessage) { this.emit('message', encode(m)); }
  of<T extends NetMessage['type']>(type: T) { return this.got.filter((m) => m.type === type) as Extract<NetMessage, { type: T }>[]; }
}
const state = (distanceM: number): RiderState => ({ distanceM, speedKmh: 36, powerW: 250, heartRate: 150, cadenceRpm: 90, wattsPerKg: 3.3, flags: 0 });

function setup() {
  let now = 0;
  const rooms = new Rooms({ now: () => now });
  const conn = (m: Partial<Extract<NetMessage, { type: 1 }>> & { name: string }) => {
    const c = new FakeConn();
    rooms.attach(c);
    c.say({ type: MsgType.JOIN, code: 'WATCH2', route: 1, jersey: 0, public: false, ...m });
    return c;
  };
  const run = (s: number) => { for (let i = 0; i < s * 5; i++) { now += 200; rooms.tick(); } };
  return { rooms, conn, run };
}

describe('spectators', () => {
  it('encode the WATCH flag and ORDER', () => {
    expect(decode(encode({ type: MsgType.JOIN, code: 'WATCH2', route: 1, jersey: 0, public: false, watch: true, name: 'X' }))).toMatchObject({ watch: true, public: false });
    expect(decode(encode({ type: MsgType.ORDER, ids: [3, 1, 200] }))).toEqual({ type: MsgType.ORDER, ids: [3, 1, 200] });
  });

  it('cannot open a room: watching an empty code is NOT_FOUND', () => {
    const { rooms, conn } = setup();
    const w = conn({ name: 'W', watch: true });
    expect(w.of(MsgType.ERROR)).toEqual([{ type: MsgType.ERROR, code: ErrorCode.NOT_FOUND }]);
    expect(rooms.rooms.size).toBe(0);
  });

  it('see the riders and their states, while the riders do not see them', () => {
    const { rooms, conn } = setup();
    const a = conn({ name: 'ANNA' });
    a.say({ type: MsgType.STATE, state: state(120) });
    const w = conn({ name: 'W', watch: true });
    expect(w.of(MsgType.WELCOME)[0]).toMatchObject({ id: 0, route: 1, code: 'WATCH2' });
    expect(w.of(MsgType.PEER).map((p) => p.name)).toEqual(['ANNA']);
    expect(w.of(MsgType.PEER_STATE).at(-1)?.state.distanceM).toBe(120);
    const b = conn({ name: 'BEN' });
    expect(w.of(MsgType.PEER).map((p) => p.name)).toEqual(['ANNA', 'BEN']);
    expect(b.of(MsgType.PEER).map((p) => p.name)).toEqual(['ANNA']); // no spectator among the riders
    expect(a.of(MsgType.PEER).map((p) => p.name)).toEqual(['BEN']);
    b.say({ type: MsgType.STATE, state: state(80) });
    expect(w.of(MsgType.PEER_STATE).at(-1)).toMatchObject({ id: 2, state: { distanceM: 80 } });
    // spectators send nothing that counts
    w.say({ type: MsgType.STATE, state: state(9999) });
    expect(a.of(MsgType.PEER_STATE).every((p) => p.state.distanceM !== 9999)).toBe(true);
    expect(rooms.info('WATCH2')).toMatchObject({ riders: 2, watching: 1 });
    b.say({ type: MsgType.LEAVE });
    expect(w.of(MsgType.GONE).map((g) => g.id)).toEqual([2]);
    a.say({ type: MsgType.LEAVE });
    expect(w.of(MsgType.ERROR).at(-1)?.code).toBe(ErrorCode.NOT_FOUND); // the room ended
    expect(rooms.rooms.size).toBe(0);
  });

  it('follow a CRIT: bots, race phase, order and result', () => {
    const { conn, run } = setup();
    const a = conn({ name: 'ANNA', route: CRIT_ROUTE });
    run(1);
    const w = conn({ name: 'W', route: CRIT_ROUTE, watch: true });
    expect(w.of(MsgType.PEER).filter((p) => p.id >= 200)).toHaveLength(7);
    expect(w.of(MsgType.RULES)).toHaveLength(1);
    expect(w.of(MsgType.RACE).at(-1)!.race[0]).toBe(Phase.WARMUP);
    let m = 0;
    for (let s = 0; s < CRIT.warmupS + CRIT.countdownS + 900; s++) {
      const phase = a.of(MsgType.RACE).at(-1)?.race[0];
      m = phase === Phase.COUNTDOWN ? 0 : m + 10;
      a.say({ type: MsgType.STATE, state: state(m) });
      run(1);
      if (phase === Phase.RESULT) break;
    }
    const views = w.of(MsgType.RACE).map((r) => r.race);
    expect(views.some((v) => v[0] === Phase.RACE && v[2] === 2)).toBe(true); // the leader's last lap
    expect(views.every((v) => v[4] === 0 && v[6] === 0 && v[7] === 0)).toBe(true);
    const orders = w.of(MsgType.ORDER);
    expect(orders.length).toBeGreaterThan(2);
    expect(orders.at(-1)!.ids).toHaveLength(8);
    expect(w.of(MsgType.RESULT)[0]!.ids).toEqual(a.of(MsgType.RESULT)[0]!.ids);
  });
});
