import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { ErrorCode, MsgType, decode, encode, type NetMessage } from '../server/protocol.mjs';
import { Rooms } from '../server/rooms.mjs';

class FakeConn extends EventEmitter {
  got: NetMessage[] = [];
  closed = false;
  send(b: Uint8Array) { this.got.push(decode(b)!); }
  close() { this.closed = true; this.emit('close'); }
  say(m: NetMessage) { this.emit('message', encode(m)); }
  of<T extends NetMessage['type']>(type: T) { return this.got.filter((m) => m.type === type) as Extract<NetMessage, { type: T }>[]; }
}
function setup(options = {}) {
  let now = 0;
  const rooms = new Rooms({ now: () => now, ...options });
  const join = (code: string, name: string, more = {}) => {
    const c = new FakeConn();
    rooms.attach(c);
    c.say({ type: MsgType.JOIN, code, route: 4, jersey: 0, public: false, name, ...more });
    return c;
  };
  return { rooms, join, tick: (n = 1) => { for (let i = 0; i < n; i++) { now += 200; rooms.tick(); } } };
}

describe('rooms guard each other', () => {
  it('a QUICK join never replaces a room that has its code', () => {
    const { rooms, join } = setup();
    const anna = join('RACE2', 'ANNA'); // private: not a quick race
    const race = rooms.rooms.get('RACE2')!.crit;
    const ben = join('RACE2', 'BEN', { quick: true });
    expect(rooms.rooms.get('RACE2')!.crit).toBe(race);
    expect(ben.of(MsgType.WELCOME)[0]!.id).toBe(2);
    expect(anna.of(MsgType.PEER).map((p) => p.name)).toContain('BEN');
  });

  it('no more rooms than the host can carry; the open ones still take riders', () => {
    const { rooms, join } = setup({ maxRooms: 2 });
    join('RACE2', 'A');
    join('RACE3', 'B');
    expect(join('RACE4', 'C').of(MsgType.ERROR)).toEqual([{ type: MsgType.ERROR, code: ErrorCode.FULL }]);
    expect(join('RACE3', 'D').of(MsgType.WELCOME)).toHaveLength(1);
    expect(rooms.rooms.size).toBe(2);
  });

  it('an error in one room ends that room only', () => {
    const { rooms, join, tick } = setup();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const anna = join('RACE2', 'ANNA');
    const ben = join('RACE3', 'BEN');
    rooms.rooms.get('RACE2')!.crit!.step = () => { throw new Error('boom'); };
    tick(2);
    expect(anna.closed).toBe(true);
    expect([...rooms.rooms.keys()]).toEqual(['RACE3']);
    expect(ben.of(MsgType.RACE).length).toBeGreaterThan(0);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
