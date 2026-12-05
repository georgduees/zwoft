// Group-ride rooms: riders join by code, the server relays their state.
// Interest management: riders within NEAR_M get every update (clients send
// ~5 Hz), riders further away at most one per FAR_EVERY_MS. A room lives
// while somebody is in it; its route and visibility come from the first
// rider.

import { ErrorCode, MsgType, NET_VERSION, decode, encode } from './protocol.mjs';

export const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const NEAR_M = 300;
export const FAR_EVERY_MS = 1000;

const validCode = (code) => code.length >= 5 && code.length <= 6 && [...code].every((c) => ROOM_ALPHABET.includes(c));

export class Rooms {
  constructor({ maxRiders = 50, now = () => Date.now() } = {}) {
    this.maxRiders = maxRiders;
    this.now = now;
    /** code -> { code, route, public, created, riders: Map<id, rider> } */
    this.rooms = new Map();
  }

  /** Takes over a connection (anything with send(bytes), close(), 'message', 'close'). */
  attach(conn) {
    const rider = { conn, room: null, id: 0, jersey: 0, name: '', state: null, lastFar: new Map() };
    conn.on('message', (bytes) => this.receive(rider, bytes));
    conn.on('close', () => this.leave(rider));
    return rider;
  }

  receive(rider, bytes) {
    const msg = decode(bytes);
    if (!msg) return;
    if (msg.type === MsgType.JOIN) this.join(rider, msg);
    else if (msg.type === MsgType.STATE && rider.room) this.relay(rider, msg.state);
    else if (msg.type === MsgType.LEAVE) this.leave(rider);
  }

  join(rider, msg) {
    if (msg.version !== NET_VERSION) {
      rider.conn.send(encode({ type: MsgType.ERROR, code: ErrorCode.VERSION }));
      rider.conn.close();
      return;
    }
    if (!validCode(msg.code)) {
      rider.conn.send(encode({ type: MsgType.ERROR, code: ErrorCode.BAD }));
      return;
    }
    this.leave(rider);
    let room = this.rooms.get(msg.code);
    if (!room) {
      room = { code: msg.code, route: msg.route, public: msg.public, created: this.now(), riders: new Map() };
      this.rooms.set(msg.code, room);
    }
    if (room.riders.size >= this.maxRiders) {
      rider.conn.send(encode({ type: MsgType.ERROR, code: ErrorCode.FULL }));
      if (!room.riders.size) this.rooms.delete(room.code);
      return;
    }
    let id = 1;
    while (room.riders.has(id)) id++;
    Object.assign(rider, { room, id, jersey: msg.jersey, name: msg.name, state: null, lastFar: new Map() });
    rider.conn.send(encode({ type: MsgType.WELCOME, id, route: room.route, code: room.code }));
    const hello = encode({ type: MsgType.PEER, id, jersey: rider.jersey, name: rider.name });
    for (const other of room.riders.values()) {
      rider.conn.send(encode({ type: MsgType.PEER, id: other.id, jersey: other.jersey, name: other.name }));
      if (other.state) rider.conn.send(encode({ type: MsgType.PEER_STATE, id: other.id, state: other.state }));
      other.conn.send(hello);
    }
    room.riders.set(id, rider);
  }

  relay(rider, state) {
    rider.state = state;
    const now = this.now();
    const bytes = encode({ type: MsgType.PEER_STATE, id: rider.id, state });
    for (const other of rider.room.riders.values()) {
      if (other === rider) continue;
      const near = !other.state || Math.abs(other.state.distanceM - state.distanceM) <= NEAR_M;
      if (!near) {
        if (now - (other.lastFar.get(rider.id) ?? -Infinity) < FAR_EVERY_MS) continue;
        other.lastFar.set(rider.id, now);
      }
      other.conn.send(bytes);
    }
  }

  leave(rider) {
    const room = rider.room;
    if (!room) return;
    room.riders.delete(rider.id);
    rider.room = null;
    const gone = encode({ type: MsgType.GONE, id: rider.id });
    for (const other of room.riders.values()) {
      other.conn.send(gone);
      other.lastFar.delete(rider.id);
    }
    if (!room.riders.size) this.rooms.delete(room.code);
  }

  /** Public rooms for the lobby, busiest first. */
  list() {
    return [...this.rooms.values()].filter((r) => r.public)
      .map((r) => ({ code: r.code, route: r.route, riders: r.riders.size }))
      .sort((a, b) => b.riders - a.riders);
  }

  /** Info about one room (public or private) for link previews. */
  info(code) {
    const r = this.rooms.get(code);
    return r ? { code: r.code, route: r.route, riders: r.riders.size, names: [...r.riders.values()].map((x) => x.name) } : null;
  }
}
