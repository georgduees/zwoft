// Group-ride rooms: riders join by code, the server relays their state.
// Interest management: riders within NEAR_M get every update (clients send
// ~5 Hz), riders further away at most one per FAR_EVERY_MS. A room lives
// while somebody is in it; its route and visibility come from the first
// rider.
// Spectators (JOIN with WATCH) see everything and are seen by nobody; they
// do not keep a room alive.
// Event rooms (a code from the schedule, server/events.mjs) take route,
// fairness and start time from the schedule; a crit event races once and
// reports its result (onResult).
// Rooms on the CRIT CIRCUIT are races: the server referees (crit.mjs) and
// fills the field with bots (crit-bots.mjs); tick() moves them on and
// sends everybody their race state.
// A cup room (JOIN flag CUP) races the crit tracks in a row (cup.mjs, no
// lives): each race once, then CUP (points, standings) and RESULT, and
// after the result and the standings TRACK with the next track (0 at the
// end, then the cup starts over).

import { CRIT, Phase } from './crit.mjs';
import { CritCore } from './crit-session.mjs';
import { CUP, Cup } from './cup.mjs';
import { findEvent, resultKey } from './events.mjs';
import { PEN_STRENGTH } from './crit-bots.mjs';
import { CRIT_TRACKS } from './tracks.mjs';
import { ErrorCode, MsgType, NET_VERSION, StateFlag, decode, encode, effortOfFlags, laneFlags, laneOfFlags } from './protocol.mjs';

export const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const NEAR_M = 300;
export const FAR_EVERY_MS = 1000;
export const MAX_WATCHERS = 100;
/** race bots have ids from here on, people below */
const BOT_ID0 = 200;
/** who a seat belongs to: the same name and jersey */
const seatName = (r) => `${r.name}/${r.jersey}`;
/** rooms at once: every race room costs the host CPU (bots, referee) */
export const MAX_ROOMS = 300;

const validCode = (code) => code.length >= 5 && code.length <= 6 && [...code].every((c) => ROOM_ALPHABET.includes(c));

/** a rider whose connection dropped (group ride or race) rides on this long (s) and can resume */
export const AWAY_S = 60;
/** a rider (5 states a second) silent this long (ms) has lost the connection: it is closed */
export const SILENT_MS = 8000;
/** where an away rider's messages go */
const OFFLINE = { send() {}, close() {} };

export class Rooms {
  /** `schedule()`: the event schedule (or null); `onResult(record)`: an event race ended. */
  constructor({ maxRiders = 50, maxRooms = MAX_ROOMS, now = () => Date.now(), schedule = () => null, onResult = () => {} } = {}) {
    this.maxRiders = maxRiders;
    this.maxRooms = maxRooms;
    this.now = now;
    this.schedule = schedule;
    this.onResult = onResult;
    /** code -> { code, route, public, created, riders: Map<id, rider> } */
    this.rooms = new Map();
  }

  /** Takes over a connection (anything with send(bytes), close(), 'message', 'close'). */
  attach(conn) {
    const rider = { conn, room: null, id: 0, jersey: 0, name: '', state: null, lastFar: new Map() };
    conn.on('message', (bytes) => {
      // an error costs this connection, not the process with everybody's rooms
      try { this.receive(rider, bytes); } catch (error) { console.error('room message failed', error); conn.close(); }
    });
    conn.on('close', () => this.drop(rider));
    return rider;
  }

  receive(rider, bytes) {
    rider.seen = this.now();
    const msg = decode(bytes);
    if (!msg) return;
    if (msg.type === MsgType.JOIN) this.join(rider, msg);
    else if (rider.watch) { if (msg.type === MsgType.LEAVE) this.leave(rider); }
    else if (msg.type === MsgType.STATE && rider.room) this.relay(rider, msg.state);
    else if (msg.type === MsgType.LEAVE) this.leave(rider);
    else if (msg.type === MsgType.USE && rider.room?.crit) {
      rider.room.crit.act(rider.id, msg.action ?? 0, msg.q ?? 0);
    }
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
    if (this.resume(rider, msg)) return;
    if (msg.watch) {
      this.watch(rider, msg.code);
      return;
    }
    // QUICK without an open race: a new one, unless the code is taken (never replace a room)
    let room = (msg.quick && this.quick(msg)) || this.rooms.get(msg.code);
    if (!room && this.rooms.size >= this.maxRooms) {
      rider.conn.send(encode({ type: MsgType.ERROR, code: ErrorCode.FULL }));
      return;
    }
    if (!room) {
      const schedule = this.schedule();
      const ev = schedule ? findEvent(schedule, msg.code, this.now()) : null;
      room = { code: msg.code, route: msg.route, public: msg.public, created: this.now(), riders: new Map(), watchers: new Set(), crit: null, event: null, cup: null, seats: new Map(), trackAt: -Infinity, cupAt: -Infinity };
      if (ev) {
        room.route = ev.event.route;
        room.public = true;
        room.event = { id: ev.event.id, name: ev.event.name, start: ev.start, pen: ev.pen, fair: ev.event.fair === 'real' ? 'real' : 'arcade' };
      }
      if (CRIT_TRACKS.includes(room.route)) {
        // a cup starts on its first track
        if (msg.cup && !ev) {
          room.cup = new Cup();
          room.route = room.cup.track;
        }
        // fairness ARCADE or REAL: from the schedule, else from the rider who opens the room
        const real = ev ? room.event.fair === 'real' : !!msg.real;
        room.crit = this.critCore(room, ev, real);
        const race = room.crit.race;
        // an event starts on time: warm up until then (or the usual 20 s when late)
        if (ev) {
          const untilS = (ev.start - this.now()) / 1000 - CRIT.countdownS;
          race.setPhase(Phase.WARMUP, Math.max(untilS, CRIT.warmupS));
        }
      }
      this.rooms.set(msg.code, room);
    }
    if (room.riders.size >= this.maxRiders) {
      rider.conn.send(encode({ type: MsgType.ERROR, code: ErrorCode.FULL }));
      if (!room.riders.size) this.rooms.delete(room.code);
      return;
    }
    const id = this.seat(room, msg);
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
      rider.conn.send(encode({ type: MsgType.RULES, real: room.crit.real, cup: !!room.cup }));
      if (room.crit.race.tacks.length) rider.conn.send(encode({ type: MsgType.TACKS, at: room.crit.race.tacks }));
      room.crit.join(id, rider.name);
      for (const b of room.crit.bots.list) {
        rider.conn.send(encode({ type: MsgType.PEER, id: b.id, jersey: b.jersey, name: b.name }));
        rider.conn.send(encode({ type: MsgType.PEER_STATE, id: b.id, state: botState(b) }));
      }
    }
  }

  /** An id for a newcomer. Points go by id: nobody gets the id of who finished the race under way and
   * left, nor (in a cup) of anybody who rode in it, but who comes back gets the own one again. */
  seat(room, msg) {
    const taken = (id) => room.riders.has(id) || room.crit?.race.riders.has(id);
    const who = seatName(msg);
    for (const [id, name] of room.seats) if (name === who && !taken(id)) return id;
    let id = 1;
    while (taken(id) || room.seats.has(id)) id++;
    if (id >= BOT_ID0) for (id = 1; taken(id);) id++; // a cup with 200 visitors: ids are used again
    if (room.cup) room.seats.set(id, who);
    return id;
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
      rider.conn.send(encode({ type: MsgType.RULES, real: c.real, cup: !!room.cup }));
      if (c.race.tacks.length) rider.conn.send(encode({ type: MsgType.TACKS, at: c.race.tacks }));
      rider.conn.send(encode({ type: MsgType.RACE, race: c.watchState() }));
      rider.conn.send(encode({ type: MsgType.ORDER, ids: c.race.order() }));
      if (c.race.phase === Phase.RESULT) rider.conn.send(encode({ type: MsgType.RESULT, ids: c.race.result }));
    }
    room.watchers.add(rider);
  }

  /** Moves the races on: bots, referee, race state for everybody (call ~5 times a second). */
  tick(now = this.now()) {
    for (const room of this.rooms.values()) {
      // an error costs this room, not the process with everybody's rooms
      try { this.tickRoom(room, now); } catch (error) { console.error(`room ${room.code} failed`, error); this.end(room); }
    }
  }

  /** Ends a broken room: everybody is disconnected (and may open it anew). */
  end(room) {
    this.rooms.delete(room.code);
    for (const r of [...room.riders.values(), ...room.watchers]) {
      r.room = null;
      r.watch = false;
      r.conn.close();
    }
  }

  tickRoom(room, now) {
    const c = room.crit;
    if (!c) {
      // group rides: riders whose connection dropped ride on, or leave
      const dt = Math.min(Math.max((now - (room.last ?? now)) / 1000, 0), 0.5);
      room.last = now;
      this.stepAway(room, dt, now);
      return;
    }
    const dt = Math.min(Math.max((now - c.last) / 1000, 0), 0.5);
    c.last = now;
    const { race, bots } = c;
    // riders whose connection dropped ride on (or leave, and the room may end)
    this.stepAway(room, dt, now);
    if (!this.rooms.has(room.code)) return;
    const humans = [...room.riders.values()];
    // the field is refilled between races
    const { added, removed } = c.refill(humans.length);
    for (const b of added) this.broadcast(room, encode({ type: MsgType.PEER, id: b.id, jersey: b.jersey, name: b.name }));
    for (const id of removed) this.broadcast(room, encode({ type: MsgType.GONE, id }));
    for (const r of humans) {
      const lane = laneOfFlags(r.state?.flags ?? 0);
      if (lane !== undefined) c.setLane(r.id, lane);
      // the cup's effort points: watts against the own FTP (the client's share)
      if (!((r.state?.flags ?? 0) & StateFlag.PAUSED)) c.effort(r.id, effortOfFlags(r.state?.flags ?? 0), dt);
    }
    const { events, result, tacks } = c.step(dt, new Map(humans.map((r) => [r.id, r.state?.distanceM ?? 0])));
    for (const e of events) if (e.kind === 'prime') this.broadcast(room, encode({ type: MsgType.PRIME, prime: e.type, id: e.id, place: e.place, points: e.points }));
    if (result) {
      if (room.cup) this.cupScore(room, result);
      this.broadcast(room, encode({ type: MsgType.RESULT, ids: result }));
      if (room.event) this.eventOver(room);
    }
    // the line-up: a connection that hangs over the start must not begin the race with the
    // warm-up's distance (often beyond the finish)
    if (race.phase === Phase.COUNTDOWN && events.some((e) => e.kind === 'phase')) {
      for (const r of humans) if (r.state) r.state = { ...r.state, distanceM: 0 };
    }
    // a cup between races: result, standings, then the next track
    if (room.cup && c.cupT !== undefined) {
      c.cupT += dt;
      if (c.cupT >= CUP.resultS + CUP.standingsS) {
        this.nextCupRace(room);
        return;
      }
    }
    if (tacks) this.broadcast(room, encode({ type: MsgType.TACKS, at: tacks }));
    for (const b of bots.list) this.broadcast(room, encode({ type: MsgType.PEER_STATE, id: b.id, state: botState(b, race.riders.get(b.id)?.lane) }));
    if (room.watchers.size) {
      const view = c.watchState();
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
      for (const [kind, value] of c.updates(r.id)) {
        if (kind === 'race') r.conn.send(encode({ type: MsgType.RACE, race: value }));
        else if (kind === 'pull') r.conn.send(encode({ type: MsgType.PULL, pct: value[0], towing: value[1] }));
        else r.conn.send(encode({ type: MsgType.REPAIR, repair: value }));
      }
    }
  }

  /** A race core for the room's track: once for events and cups, else on a loop. */
  critCore(room, ev, real) {
    const core = new CritCore({ seed: this.now() & 0xffff, track: room.route, once: !!ev || !!room.cup, botId0: BOT_ID0, strength: ev?.pen ? PEN_STRENGTH[ev.pen] ?? 1 : 1 });
    // a flat is fixed by pedalling on the spot: cadence (or power) from the riders' states
    core.pedaling = (id) => { const h = room.riders.get(id); return !h || (h.state?.cadenceRpm ?? 0) >= 20 || (h.state?.powerW ?? 0) > 20; };
    return Object.assign(core, { last: this.now(), real });
  }

  /** An event race ended: its result, if any person finished it or rode to its end. */
  eventOver(room) {
    const { race } = room.crit;
    const ids = race.phase === Phase.RACE ? race.order().filter((id) => race.riders.get(id).racing) : race.result;
    if (ids.some((id) => race.riders.get(id) && !race.riders.get(id).bot)) this.onResult(eventResult(room, race, ids));
  }

  /** A cup race ended: points to everybody (before the RESULT). */
  cupScore(room, result) {
    const cup = room.cup;
    cup.score(result, room.crit.bonus());
    room.crit.cupT = 0;
    this.broadcast(room, encode({ type: MsgType.CUP, round: cup.round, races: cup.races, over: cup.over, standings: cup.standings(), white: cup.white() }));
  }

  /** The cup's next race (a new race on the next track), or after the last one a new cup. */
  nextCupRace(room) {
    const old = room.crit;
    if (room.cup.over) {
      this.broadcast(room, encode({ type: MsgType.TRACK, route: 0 }));
      room.cup = new Cup();
      room.cupAt = this.now();
      room.seats = new Map([...room.riders.values()].map((r) => [r.id, seatName(r)]));
    }
    room.trackAt = this.now();
    room.route = room.cup.track;
    // the old field goes; the new race fills its own on the next tick
    for (const b of old.bots.list) this.broadcast(room, encode({ type: MsgType.GONE, id: b.id }));
    room.crit = this.critCore(room, null, old.real);
    for (const r of room.riders.values()) room.crit.join(r.id, r.name);
    this.broadcast(room, encode({ type: MsgType.TRACK, route: room.route }));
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

  /** Whether a rider whose connection dropped keeps the seat: on a group ride, in a race they
   * race in (until it ends), and in a cup, between its races too (the points are worth it). */
  keeps(room, id) {
    if (!room.crit || room.cup) return true;
    const { race } = room.crit;
    return race.phase === Phase.RACE && !!race.riders.get(id)?.racing;
  }

  /** A connection closed. Who keeps the seat stays AWAY_S as if still riding (at the last speed,
   * nobody sees them go) and can resume; the others (warm-up, result, spectators) leave. */
  drop(rider) {
    const room = rider.room;
    if (!room || rider.watch || !this.keeps(room, rider.id)) {
      this.leave(rider);
      return;
    }
    rider.away = { since: this.now(), v: Math.max(0, (rider.state?.speedKmh ?? 0) / 3.6) };
    rider.conn = OFFLINE;
  }

  /** A page reconnecting (JOIN RESUME): its seat back if it is still away in that room. A reloaded page
   * (no RESUME) starts anew, but between a cup's races it takes its seat (the points) too. */
  resume(rider, msg) {
    const room = this.rooms.get(msg.code);
    // away, or silent: the server may not have noticed the drop yet (the page notices first)
    const now = this.now();
    const old = room && [...room.riders.values()].find((o) => (o.away || (msg.resume && now - (o.seen ?? 0) > 1000)) && o.name === msg.name && o.jersey === msg.jersey);
    if (!old || msg.watch) return false;
    const race = room.crit?.race;
    if (!msg.resume && !(room.cup && !(race.phase === Phase.RACE && race.riders.get(old.id)?.racing))) return false;
    // the old connection is done: its late close must not touch the seat
    old.room = null;
    old.conn.close();
    Object.assign(rider, { room, id: old.id, jersey: old.jersey, name: old.name, state: old.state, lastFar: old.lastFar, away: null });
    room.riders.set(rider.id, rider);
    rider.conn.send(encode({ type: MsgType.WELCOME, id: rider.id, route: room.route, code: room.code }));
    // the cup went on (or ended) meanwhile
    if (room.cupAt >= old.seen) rider.conn.send(encode({ type: MsgType.TRACK, route: 0 }));
    else if (room.trackAt >= old.seen) rider.conn.send(encode({ type: MsgType.TRACK, route: room.route }));
    for (const other of room.riders.values()) {
      if (other === rider) continue;
      rider.conn.send(encode({ type: MsgType.PEER, id: other.id, jersey: other.jersey, name: other.name }));
      if (other.state) rider.conn.send(encode({ type: MsgType.PEER_STATE, id: other.id, state: other.state }));
    }
    const c = room.crit;
    if (c) {
      // what changed meanwhile went nowhere: send the whole race state again
      c.sent.delete(rider.id);
      rider.conn.send(encode({ type: MsgType.RULES, real: c.real, cup: !!room.cup }));
      rider.conn.send(encode({ type: MsgType.TACKS, at: c.race.tacks }));
      for (const b of c.bots.list) {
        rider.conn.send(encode({ type: MsgType.PEER, id: b.id, jersey: b.jersey, name: b.name }));
        rider.conn.send(encode({ type: MsgType.PEER_STATE, id: b.id, state: botState(b) }));
      }
    }
    return true;
  }

  /** QUICK: the public crit race to join now, or null (then the rider opens one). Same fairness,
   * not a cup or an event, room to spare; a race about to start first (warm-up, result,
   * countdown), then one under way (warm up until its next start); fuller rooms first. */
  quick(msg) {
    const wait = { [Phase.WARMUP]: 0, [Phase.COUNTDOWN]: 0, [Phase.RESULT]: 1, [Phase.RACE]: 2 };
    let best = null;
    let bestScore = Infinity;
    for (const r of this.rooms.values()) {
      const c = r.crit;
      if (!r.public || !c || r.cup || r.event || c.real !== !!msg.real || r.riders.size >= this.maxRiders) continue;
      const score = (wait[c.race.phase] ?? 3) * 1000 - r.riders.size;
      if (score < bestScore) { best = r; bestScore = score; }
    }
    return best;
  }

  /** Away riders ride on at their last speed (in a cup between races they stand); after AWAY_S, or
   * when they no longer keep the seat, they leave. */
  stepAway(room, dt, now) {
    for (const r of [...room.riders.values()]) {
      // a silent connection is dead (no close from the network): close it, the rider is dropped
      if (!r.away && r.state && now - (r.seen ?? now) > SILENT_MS) r.conn.close();
      if (!r.away) continue;
      if (now - r.away.since > AWAY_S * 1000 || !this.keeps(room, r.id)) {
        this.leave(r);
        continue;
      }
      const racer = room.crit?.race.riders.get(r.id);
      if (room.crit && (room.crit.race.phase !== Phase.RACE || !racer?.racing || racer.finished !== null)) {
        r.away.v = 0;
        if (r.state) r.state = { ...r.state, speedKmh: 0, powerW: 0, flags: laneFlags(laneOfFlags(r.state.flags)) };
      }
      if (r.state) this.relay(r, { ...r.state, distanceM: r.state.distanceM + r.away.v * dt });
    }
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
    room.crit?.leave(rider.id);
    // the last one leaves an event race: who finished it before still gets the result
    if (room.event && !room.riders.size && room.crit?.race.phase === Phase.RACE) this.eventOver(room);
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

/** What an event race leaves behind: who, in which order, how fast. */
function eventResult(room, race, ids) {
  const e = room.event;
  return {
    key: resultKey(e.id, e.start, e.pen), id: e.id, name: e.name, pen: e.pen, route: room.route, start: e.start, fair: e.fair,
    riders: ids.map((id, i) => {
      const r = race.riders.get(id);
      return {
        place: i + 1, name: r?.name ?? '?', bot: !!r?.bot,
        timeS: r && r.finished !== null ? Math.round((r.finished - race.raceStart) * 10) / 10 : null,
        km: Math.round(Math.min(r?.m ?? 0, race.laps * race.lapM)) / 1000,
      };
    }),
  };
}


/** A bot as a rider state for the clients (distance >= 0 on the wire). */
function botState(b, lane) {
  return {
    distanceM: Math.max(0, b.m), speedKmh: b.v * 3.6, powerW: b.powerW, heartRate: 0,
    cadenceRpm: b.v > 0.5 ? b.cadence : 0, wattsPerKg: b.powerW / b.kg, flags: laneFlags(lane),
  };
}
