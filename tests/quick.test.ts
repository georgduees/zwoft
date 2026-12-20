import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { CRIT, Phase } from '../server/crit.mjs';
import { MsgType, decode, encode, type NetMessage } from '../server/protocol.mjs';
import { Rooms } from '../server/rooms.mjs';

class FakeConn extends EventEmitter {
  got: NetMessage[] = [];
  send(b: Uint8Array) { this.got.push(decode(b)!); }
  close() { this.emit('close'); }
  say(m: NetMessage) { this.emit('message', encode(m)); }
  of<T extends NetMessage['type']>(type: T) { return this.got.filter((m) => m.type === type) as Extract<NetMessage, { type: T }>[]; }
}

function server() {
  let now = 0;
  const rooms = new Rooms({ now: () => now });
  const join = (name: string, code: string, flags: Partial<{ quick: boolean; public: boolean; cup: boolean; real: boolean }> = {}) => {
    const c = new FakeConn();
    rooms.attach(c);
    c.say({ type: MsgType.JOIN, code, route: 4, jersey: 1, public: true, name, ...flags });
    return c;
  };
  const run = (s: number) => { for (let i = 0; i < s * 5; i++) { now += 200; rooms.tick(); } };
  return { rooms, join, run };
}
const roomOf = (c: FakeConn) => c.of(MsgType.WELCOME)[0]!.code;

describe('QUICK RACE', () => {
  it('opens a public crit race when there is none, then puts the next riders into it', () => {
    const { rooms, join } = server();
    const anna = join('ANNA', 'QAAAA', { quick: true });
    expect(roomOf(anna)).toBe('QAAAA');
    expect(rooms.list()).toEqual([{ code: 'QAAAA', route: 4, riders: 1 }]);
    const ben = join('BEN', 'QBBBB', { quick: true });
    expect(roomOf(ben)).toBe('QAAAA');
    expect(ben.of(MsgType.PEER).map((p) => p.name)).toContain('ANNA');
  });

  it('skips private rooms, cups, events and the other fairness', () => {
    const { join } = server();
    join('P', 'PRIVA', { public: false });
    join('C', 'CUPPP', { cup: true });
    join('R', 'REAAA', { real: true });
    expect(roomOf(join('ANNA', 'QAAAA', { quick: true }))).toBe('QAAAA');
    expect(roomOf(join('REAL', 'QRRRR', { quick: true, real: true }))).toBe('REAAA');
  });

  it('prefers a race about to start over one under way', () => {
    const { join, run } = server();
    join('A', 'UNDER');
    run(CRIT.warmupS + CRIT.countdownS + 2); // UNDER races now
    join('B', 'SNEXT');
    const q = join('C', 'QCCCC', { quick: true });
    expect(roomOf(q)).toBe('SNEXT');
    // with only the race under way, you join it and warm up until its next start
    const { join: join2, run: run2, rooms: rooms2 } = server();
    join2('A', 'UNDER');
    run2(CRIT.warmupS + CRIT.countdownS + 2);
    expect(roomOf(join2('C', 'QCCCC', { quick: true }))).toBe('UNDER');
    expect(rooms2.rooms.get('UNDER')!.crit!.race.phase).toBe(Phase.RACE);
  });
});
