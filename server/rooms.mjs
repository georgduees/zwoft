// Group-ride rooms: riders join by code, the server relays their state.
// Interest management: riders within NEAR_M get every update (clients send
// ~5 Hz), riders further away at most one per FAR_EVERY_MS. A room lives
// while somebody is in it; its route and visibility come from the first
// rider.
// Spectators (JOIN with WATCH) see everything and are seen by nobody; they
// do not keep a room alive.
// Rooms on the CRIT CIRCUIT are races: the server referees (crit.mjs) and
// fills the field with bots (crit-bots.mjs); tick() moves them on and
// sends everybody their race state.

import { CritRace, Phase } from './crit.mjs';
import { CRIT_ROUTE, CritBots, FIELD, REF } from './crit-bots.mjs';
import { ErrorCode, MsgType, NET_VERSION, decode, encode } from './protocol.mjs';

export const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const NEAR_M = 300;
export const FAR_EVERY_MS = 1000;
export const MAX_WATCHERS = 100;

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
    else if (rider.watch) { if (msg.type === MsgType.LEAVE) this.leave(rider); }
    else if (msg.type === MsgType.STATE && rider.room) this.relay(rider, msg.state);
    else if (msg.type === MsgType.LEAVE) this.leave(rider);
    else if (msg.type === MsgType.USE && rider.room?.crit) rider.room.crit.race.use(rider.id);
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
    if (msg.watch) {
      this.watch(rider, msg.code);
      return;
    }
    let room = this.rooms.get(msg.code);
    if (!room) {
      room = { code: msg.code, route: msg.route, public: msg.public, created: this.now(), riders: new Map(), watchers: new Set(), crit: null };
      if (msg.route === CRIT_ROUTE) {
        const race = new CritRace({ seed: this.now() & 0xffff });
        // fairness ARCADE or REAL comes from the rider who opens the room
        room.crit = { race, bots: new CritBots(race, { id0: 200 }), t: 0, last: this.now(), sent: new Map(), real: !!msg.real, tacks: '' };
      }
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
    for (const w of room.watchers) w.conn.send(hello);
    room.riders.set(id, rider);
    if (room.crit) {
      rider.conn.send(encode({ type: MsgType.RULES, real: room.crit.real }));
      if (room.crit.race.tacks.length) rider.conn.send(encode({ type: MsgType.TACKS, at: room.crit.race.tacks }));
      room.crit.race.join(id, { name: rider.name });
      for (const b of room.crit.bots.list) {
        rider.conn.send(encode({ type: MsgType.PEER, id: b.id, jersey: b.jersey, name: b.name }));
        rider.conn.send(encode({ type: MsgType.PEER_STATE, id: b.id, state: botState(b) }));
      }
    }
  }

  /** A spectator: the room's riders, bots and race, without being one. */
  watch(rider, code) {
    const room = this.rooms.get(code);
    if (!room) {
      rider.conn.send(encode({ type: MsgType.ERROR, code: ErrorCode.NOT_FOUND }));
      return;
    }
    if (room.watchers.size >= MAX_WATCHERS) {
      rider.conn.send(encode({ type: MsgType.ERROR, code: ErrorCode.FULL }));
      return;
    }
    Object.assign(rider, { room, id: 0, watch: true, state: null });
    rider.conn.send(encode({ type: MsgType.WELCOME, id: 0, route: room.route, code: room.code }));
    const others = [...room.riders.values(), ...(room.crit?.bots.list.map((b) => ({ id: b.id, jersey: b.jersey, name: b.name, state: botState(b) })) ?? [])];
    for (const o of others) {
      rider.conn.send(encode({ type: MsgType.PEER, id: o.id, jersey: o.jersey, name: o.name }));
      if (o.state) rider.conn.send(encode({ type: MsgType.PEER_STATE, id: o.id, state: o.state }));
    }
    const c = room.crit;
    if (c) {
      rider.conn.send(encode({ type: MsgType.RULES, real: c.real }));
      if (c.race.tacks.length) rider.conn.send(encode({ type: MsgType.TACKS, at: c.race.tacks }));
      rider.conn.send(encode({ type: MsgType.RACE, race: watchState(c.race) }));
      rider.conn.send(encode({ type: MsgType.ORDER, ids: c.race.order() }));
      if (c.race.phase === Phase.RESULT) rider.conn.send(encode({ type: MsgType.RESULT, ids: c.race.result }));
    }
    room.watchers.add(rider);
  }

  /** Moves the races on: bots, referee, race state for everybody (call ~5 times a second). */
  tick(now = this.now()) {
    for (const room of this.rooms.values()) {
      const c = room.crit;
      if (!c) continue;
      const dt = Math.min(Math.max((now - c.last) / 1000, 0), 0.5);
      c.last = now;
      c.t += dt;
      const { race, bots } = c;
      const humans = [...room.riders.values()];
      const at = humans.map((r) => r.state?.distanceM ?? 0);
      // the field is refilled between races
      if (race.phase !== Phase.RACE) {
        const { added, removed } = bots.fill(FIELD - humans.length);
        for (const b of added) this.broadcast(room, encode({ type: MsgType.PEER, id: b.id, jersey: b.jersey, name: b.name }));
        for (const id of removed) this.broadcast(room, encode({ type: MsgType.GONE, id }));
      }
      bots.tick(dt, at);
      const before = race.phase;
      race.tick(c.t, new Map([...humans.map((r, i) => [r.id, at[i]]), ...bots.list.map((b) => [b.id, b.m])]));
      bots.useItems(at);
      if (before !== race.phase && race.phase === Phase.RESULT) {
        this.broadcast(room, encode({ type: MsgType.RESULT, ids: race.result }));
      }
      const tacks = race.tacks;
      if (tacks.join() !== c.tacks) {
        c.tacks = tacks.join();
        this.broadcast(room, encode({ type: MsgType.TACKS, at: tacks }));
      }
      for (const b of bots.list) this.broadcast(room, encode({ type: MsgType.PEER_STATE, id: b.id, state: botState(b) }));
      const field = [...race.riders.values()].filter((r) => r.racing).length;
      if (room.watchers.size) {
        const view = watchState(race);
        if (view.join() !== c.view) {
          c.view = view.join();
          for (const w of room.watchers) w.conn.send(encode({ type: MsgType.RACE, race: view }));
        }
        const order = race.order().join();
        if (order !== c.order && now - (c.orderAt ?? -Infinity) >= 1000) {
          c.order = order;
          c.orderAt = now;
          const bytes = encode({ type: MsgType.ORDER, ids: race.order() });
          for (const w of room.watchers) w.conn.send(bytes);
        }
      }
      for (const r of humans) {
        const me = race.riders.get(r.id);
        const racing = (race.phase === Phase.RACE || race.phase === Phase.RESULT) && me?.racing;
        const state = [race.phase, race.left, race.lapOf(r.id), race.laps, racing ? race.placeOf(r.id) : 0, field, me?.item ?? 0, race.fxOf(r.id)];
        const key = state.join();
        if (c.sent.get(r.id) === key) continue;
        c.sent.set(r.id, key);
        r.conn.send(encode({ type: MsgType.RACE, race: state }));
      }
    }
  }

  /** To everybody in the room, spectators too. */
  broadcast(room, bytes) {
    for (const r of room.riders.values()) r.conn.send(bytes);
    for (const w of room.watchers) w.conn.send(bytes);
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
    for (const w of rider.room.watchers) w.conn.send(bytes);
  }

  leave(rider) {
    const room = rider.room;
    if (!room) return;
    rider.room = null;
    if (rider.watch) {
      room.watchers.delete(rider);
      rider.watch = false;
      return;
    }
    room.riders.delete(rider.id);
    room.crit?.race.leave(rider.id);
    room.crit?.sent.delete(rider.id);
    const gone = encode({ type: MsgType.GONE, id: rider.id });
    for (const other of room.riders.values()) {
      other.conn.send(gone);
      other.lastFar.delete(rider.id);
    }
    for (const w of room.watchers) w.conn.send(gone);
    if (!room.riders.size) {
      // the room ends: spectators learn it is gone
      for (const w of room.watchers) {
        w.room = null;
        w.watch = false;
        w.conn.send(encode({ type: MsgType.ERROR, code: ErrorCode.NOT_FOUND }));
      }
      this.rooms.delete(room.code);
    }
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
    return r ? { code: r.code, route: r.route, riders: r.riders.size, watching: r.watchers.size, names: [...r.riders.values()].map((x) => x.name) } : null;
  }
}

/** The race as a spectator sees it: no place, item or effects; the leader's lap. */
function watchState(race) {
  const leader = race.order()[0];
  const field = [...race.riders.values()].filter((r) => r.racing).length;
  return [race.phase, race.left, leader === undefined ? 0 : race.lapOf(leader), race.laps, 0, field, 0, 0];
}

/** A bot as a rider state for the clients (distance >= 0 on the wire). */
function botState(b) {
  return {
    distanceM: Math.max(0, b.m), speedKmh: b.v * 3.6, powerW: b.powerW, heartRate: 0,
    cadenceRpm: b.v > 0.5 ? b.cadence : 0, wattsPerKg: b.powerW / REF.riderKg, flags: 0,
  };
}
