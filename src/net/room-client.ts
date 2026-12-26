// The browser side of a group-ride room: joins by code, sends our state,
// keeps the other riders with their latest state and reconnects (rejoins)
// after a dropped connection.

import { ErrorCode, MsgType, decode, encode, type RiderState } from '../../server/protocol.mjs';
import { NetStatus } from '../bridge/layout';
import type { Transport, TransportFactory } from './transport';

export type NetStatusValue = (typeof NetStatus)[keyof typeof NetStatus];

export interface JoinRequest {
  code: string;
  route: number;
  name: string;
  jersey: number;
  public: boolean;
  /** CRIT room you open: fairness REAL (else ARCADE) */
  real?: boolean;
  /** spectator: see the room without riding in it */
  watch?: boolean;
  /** a public crit race to ride now: the server picks the room (`code` opens a new one) */
  quick?: boolean;
  /** reconnecting after a drop: the server gives back your seat (same id, still in the race) */
  resume?: boolean;
  /** CRIT room you open: race the cup */
  cup?: boolean;
}

/** A cup race ended (server CUP): races done, races, over, standings [id, points] best first, the white jersey [id, effort %]. */
export interface CupStanding { round: number; races: number; over: boolean; standings: [number, number][]; white: [number, number] | null }

export interface Peer {
  id: number;
  name: string;
  jersey: number;
  state: RiderState | null;
  /** when the state arrived (ms, client clock) */
  at: number;
}

export const RETRY_MS = [1000, 2000, 5000, 10000];
/** a CRIT room sends the race state every second: this long (ms) without a word, the connection is dead */
export const SILENT_MS = 5000;
/** no WELCOME this long (ms) after connecting: try again (browsers wait minutes; the seat is kept 60 s) */
export const CONNECT_MS = 10_000;
/** how far a peer's position is extrapolated without news */
export const EXTRAPOLATE_MAX_MS = 2000;

export interface RoomEvents {
  onStatus?: (status: NetStatusValue) => void;
  onPeer?: (peer: Peer, joined: boolean) => void;
  /** CRIT rooms: your race state changed (phase, left, lap, laps, place, field, item, fx) */
  onRace?: (race: number[]) => void;
  /** CRIT rooms: a race ended, rider ids in finishing order */
  onResult?: (ids: number[]) => void;
  /** CRIT rooms: tacks on the road changed (race metres) */
  onTacks?: (at: number[]) => void;
  /** CRIT rooms, spectators: rider ids in race order */
  onOrder?: (ids: number[]) => void;
  /** CRIT: your banked pull (%) and riders on your wheel */
  onPull?: (pct: number, towing: number) => void;
  /** CRIT: flat % (255 none), spare tubes, 1 = you can throw a tube */
  onRepair?: (repair: number[]) => void;
  /** cup rooms: a race was scored (comes before its RESULT) */
  onCup?: (cup: CupStanding) => void;
  /** cup rooms: the next race is on this track (0: the cup is over) */
  onTrack?: (route: number) => void;
  /** CRIT: someone crossed a sprint or climb prime in the points */
  onPrime?: (type: 'sprint' | 'climb', id: number, place: number, points: number) => void;
}

export class RoomClient {
  status: NetStatusValue = NetStatus.OFF;
  id = 0;
  code = '';
  route = 0;
  error = 0;
  readonly peers = new Map<number, Peer>();
  /** last RACE state in a CRIT room, null elsewhere */
  race: number[] | null = null;
  /** CRIT room fairness: REAL (true W/kg) or ARCADE */
  real = false;
  /** a CRIT room racing the cup */
  cup = false;
  private transport: Transport | null = null;
  private request: JoinRequest | null = null;
  /** this request was welcomed once: reconnects resume */
  private joined = false;
  private attempt = 0;
  /** when the server was last heard */
  private heard = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  /** gives up on a connection that never gets us into the room */
  private hanging: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly factory: TransportFactory,
    private readonly events: RoomEvents = {},
    private readonly now: () => number = () => performance.now(),
  ) {}

  join(request: JoinRequest): void {
    if (this.request && this.request.code === request.code && this.status !== NetStatus.ERROR) return;
    this.leave();
    this.request = request;
    this.joined = false;
    this.connect();
  }

  leave(): void {
    this.request = null;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    clearTimeout(this.hanging);
    if (this.transport) {
      this.transport.send(encode({ type: MsgType.LEAVE }));
      const t = this.transport;
      this.transport = null;
      t.close();
    }
    this.id = 0;
    this.race = null;
    this.real = false;
    this.cup = false;
    this.setStatus(NetStatus.OFF);
    this.dropPeers();
  }

  /** Fires your CRIT item; `action` 1 = a pump stroke, 2 = throw your tube (q: timing 0-2). */
  use(action = 0, q = 0): void {
    if (this.status === NetStatus.JOINED) this.transport?.send(encode(action ? { type: MsgType.USE, action, q } : { type: MsgType.USE }));
  }

  sendState(state: RiderState): void {
    const t = this.transport;
    if (this.status !== NetStatus.JOINED || !t) return;
    // a race room gone quiet: the network died without a close; reconnect now (and resume)
    if (this.race && this.now() - this.heard > SILENT_MS) {
      t.close();
      t.onclose();
      return;
    }
    t.send(encode({ type: MsgType.STATE, state }));
  }

  /** A peer's distance now, extrapolated from its last state and speed. */
  distanceOf(peer: Peer, now = this.now()): number | null {
    const s = peer.state;
    if (!s) return null;
    if (s.flags & 1) return s.distanceM;
    return s.distanceM + (s.speedKmh / 3.6) * Math.min(now - peer.at, EXTRAPOLATE_MAX_MS) / 1000;
  }

  private connect(): void {
    const request = this.request;
    if (!request) return;
    this.setStatus(NetStatus.CONNECTING);
    const t = this.factory();
    this.transport = t;
    clearTimeout(this.hanging);
    this.hanging = setTimeout(() => {
      if (this.transport !== t || this.status !== NetStatus.CONNECTING) return;
      t.close();
      t.onclose();
    }, CONNECT_MS);
    t.onopen = () => {
      if (this.transport !== t) return;
      // a reconnect of this page (not the first join) asks for its seat back
      t.send(encode({ type: MsgType.JOIN, ...request, resume: this.joined }));
    };
    t.onmessage = (bytes) => { if (this.transport === t) this.receive(bytes); };
    t.onclose = () => {
      if (this.transport !== t) return;
      this.transport = null;
      if (this.request && this.status !== NetStatus.ERROR) this.setStatus(NetStatus.CONNECTING);
      this.dropPeers();
      if (!this.request || this.status === NetStatus.ERROR) return;
      const delay = RETRY_MS[Math.min(this.attempt++, RETRY_MS.length - 1)] as number;
      this.retry = setTimeout(() => { this.retry = null; this.connect(); }, delay);
    };
  }

  private receive(bytes: Uint8Array): void {
    this.heard = this.now();
    const msg = decode(bytes);
    if (!msg) return;
    switch (msg.type) {
      case MsgType.WELCOME:
        this.joined = true;
        // reconnects go back to the room we got (QUICK: the one the server picked); if it is gone
        // by then they open it again: with its route (a link's guest asked without knowing it)
        if (this.request) this.request = { ...this.request, code: msg.code, route: msg.route, quick: false };
        this.id = msg.id;
        this.route = msg.route;
        this.code = msg.code;
        clearTimeout(this.hanging);
        this.attempt = 0;
        this.error = 0;
        this.setStatus(NetStatus.JOINED);
        break;
      case MsgType.PEER: {
        const peer: Peer = { id: msg.id, name: msg.name, jersey: msg.jersey, state: null, at: 0 };
        this.peers.set(peer.id, peer);
        this.events.onPeer?.(peer, true);
        break;
      }
      case MsgType.PEER_STATE: {
        const peer = this.peers.get(msg.id);
        if (peer) { peer.state = msg.state; peer.at = this.now(); }
        break;
      }
      case MsgType.GONE: {
        const peer = this.peers.get(msg.id);
        if (peer) { this.peers.delete(msg.id); this.events.onPeer?.(peer, false); }
        break;
      }
      case MsgType.RACE:
        this.race = msg.race;
        this.events.onRace?.(msg.race);
        break;
      case MsgType.RESULT:
        this.events.onResult?.(msg.ids);
        break;
      case MsgType.RULES:
        this.real = msg.real;
        this.cup = !!msg.cup;
        if (this.request) this.request = { ...this.request, real: this.real, cup: this.cup };
        break;
      case MsgType.CUP:
        this.events.onCup?.({ round: msg.round, races: msg.races, over: msg.over, standings: msg.standings, white: msg.white ?? null });
        break;
      case MsgType.PRIME:
        this.events.onPrime?.(msg.prime, msg.id, msg.place, msg.points);
        break;
      case MsgType.TRACK:
        if (msg.route) this.route = msg.route;
        this.events.onTrack?.(msg.route);
        break;
      case MsgType.TACKS:
        this.events.onTacks?.(msg.at);
        break;
      case MsgType.ORDER:
        this.events.onOrder?.(msg.ids);
        break;
      case MsgType.PULL:
        this.events.onPull?.(msg.pct, msg.towing);
        break;
      case MsgType.REPAIR:
        this.events.onRepair?.(msg.repair);
        break;
      case MsgType.ERROR:
        this.error = msg.code;
        this.setStatus(NetStatus.ERROR);
        if (msg.code !== ErrorCode.BAD) this.transport?.close();
        break;
    }
  }

  private dropPeers(): void {
    for (const peer of this.peers.values()) this.events.onPeer?.(peer, false);
    this.peers.clear();
  }

  private setStatus(status: NetStatusValue): void {
    if (status === this.status) return;
    this.status = status;
    this.events.onStatus?.(status);
  }
}
