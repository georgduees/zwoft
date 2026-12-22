// Group ride on the host side: turns the cart's ROOM messages into room
// actions, sends our state ~5 times a second, writes the nearest riders
// into the GPIO rider slots and works out the slipstream for the physics.
// Cup rooms: the result with points, the standings CUP.resultS later, the
// next track to the cart (H2C.TRACK); after the last race TRACK 0 ends the
// ride and we leave the room (the server starts a new cup).

import { occurrences, startRooms, type Schedule } from '../../server/events.mjs';
import { Phase } from '../../server/crit.mjs';
import { CUP } from '../../server/cup.mjs';
import { StateFlag, effortFlags, laneFlags, laneOfFlags } from '../../server/protocol.mjs';
import { laneWeight } from '../../server/rules/lanes.mjs';
import { writeS16 } from '../bridge/live';
import { H2C, NetStatus, PIN, RIDER_BYTES, RIDER_SLOTS, RiderFlag, RoomAction, Scene, cartLane, slotJersey, type Gpio } from '../bridge/layout';
import { encodeText, type Sender } from '../bridge/mailbox';
import { draftFactor } from '../physics/draft';
import { RoomClient, type CupStanding, type Peer } from '../net/room-client';
import { PrimeTally, badgesOf } from './primes';
import { PANEL_LINES, cupHead, jerseyLines, cupResultLines, cupStandingsLines, panelPayload, primeLines, primeToast, resultLines } from './panel';
import type { TransportFactory } from '../net/transport';

export const SEND_EVERY_MS = 200;

export interface LobbyRoom { code: string; route: number; riders: number }

export interface GroupOptions {
  transport: TransportFactory;
  /** rider name (A-Z 0-9 . _ -, up to 8) */
  name: () => string;
  /** public rooms for the lobby */
  lobby?: () => Promise<LobbyRoom[]>;
  /** room code from the page link (#CODE), offered to the menu */
  invite?: string | null;
  toast?: (text: string) => void;
  /** the event schedule (public/events.json) */
  schedule?: () => Promise<Schedule | null>;
  /** your start pen for events with pens (by W/kg) */
  pen?: () => string;
  /** wall clock (ms since 1970) for the schedule */
  clock?: () => number;
  /** we joined a room (mock mode adds simulated riders) */
  onJoin?: (code: string, route: number) => void;
  now?: () => number;
}

export interface MyState {
  scene: number;
  speedKmh: number;
  powerW: number;
  heartRate: number;
  cadenceRpm: number;
  riderKg: number;
  /** your FTP: the room's cup counts your watts against it (effort points) */
  ftpW?: number;
}

export interface UpcomingEvent { name: string; route: number; minutes: number; code: string }

/**
 * The next events for the menu (at most 3, each event once): running
 * ones (started up to 10 min ago) as 0, then the coming 72 h; your pen's
 * room where an event has pens. `minutes`: up to 180 as is, beyond that
 * 180 + hours (one byte).
 */
export function upcomingEvents(schedule: Schedule | null, now: number, pen: string): UpcomingEvent[] {
  if (!schedule) return [];
  const next = occurrences(schedule, now - 10 * 60_000, now + 72 * 3_600_000)
    .filter((o, i, all) => all.findIndex((x) => x.event === o.event) === i);
  return next.slice(0, 3).map(({ event, start }) => {
    const min = Math.max(0, Math.ceil((start - now) / 60_000));
    const room = startRooms(event, start).find((r) => r.pen === (event.pens ? pen : '')) ?? startRooms(event, start)[0]!;
    return {
      name: `${event.name}${room.pen ? ` ${room.pen}` : ''}`.slice(0, 16),
      route: event.route,
      minutes: min <= 180 ? min : Math.min(255, 180 + Math.ceil(min / 60)),
      code: room.code,
    };
  });
}

/** H2C.TACKS: count, then race metres as u16 little endian (at most 16). */
export function tacksPayload(at: number[]): number[] {
  const list = at.slice(0, 16).map((m) => Math.min(65535, Math.max(0, Math.round(m))));
  return [list.length, ...list.flatMap((m) => [m & 0xff, m >> 8])];
}

/** The cart's distance: 16.16 fixed point km in 4 bytes. */
export function readDistanceM(gpio: Gpio): number {
  const raw = ((gpio[PIN.DISTANCE] ?? 0) | ((gpio[PIN.DISTANCE + 1] ?? 0) << 8) | ((gpio[PIN.DISTANCE + 2] ?? 0) << 16) | ((gpio[PIN.DISTANCE + 3] ?? 0) << 24));
  return Math.max(0, (raw / 65536) * 1000);
}

export class GroupRide {
  readonly client: RoomClient;
  /** drag saved right now, 0..1 */
  draft = 0;
  invite: string | null;
  private lastSent = -Infinity;
  /** the result panel is up */
  private resultUp = false;
  /** cup rooms: the last scored race, and when to show its standings (ms) */
  private cupScore: CupStanding | null = null;
  /** cup rooms: each rider's points of the last race (place, help, effort: the standings' growth) */
  private racePoints = new Map<number, number>();
  private standingsAt: number | null = null;
  /** the cup ended: no more tracks for the cart */
  private cupOver = false;
  /** the room's last REPAIR state (flat %, tubes, can throw) */
  private lastRepair: number[] | null = null;
  /** sprint and climb points of this race, and of the cup (the jerseys) */
  private primes = new PrimeTally();
  private cupPrimes = new PrimeTally();
  /** cup rooms: the jersey badges by rider id */
  badges = new Map<number, number>();
  /** cup rooms: your badges */
  get myBadges(): number { return this.badges.get(this.client.id) ?? 0; }
  /** cup rooms: race wins by rider id */
  private wins = new Map<number, number>();
  private readonly now: () => number;

  /** Your cup points in a cup room (null: no cup). */
  get cupPoints(): number | null {
    if (!this.client.cup) return null;
    return this.cupScore?.standings.find(([id]) => id === this.client.id)?.[1] ?? 0;
  }

  constructor(private readonly gpio: Gpio, private readonly mailbox: Sender, private readonly options: GroupOptions) {
    this.now = options.now ?? (() => performance.now());
    this.invite = options.invite ?? null;
    this.client = new RoomClient(options.transport, {
      onStatus: () => this.sendStatus(),
      onPeer: (peer, joined) => this.peerChanged(peer, joined),
      // CRIT rooms: the server referees; the cart gets the same messages as against bots
      onRace: (race) => {
        // a new race: no prime points yet
        if (race[0] === Phase.COUNTDOWN) this.primes = new PrimeTally();
        this.mailbox.send(H2C.RACE, race);
        // the result panel goes when the next warm-up starts
        if (this.resultUp && race[0] !== Phase.RESULT) {
          this.mailbox.send(H2C.PANEL, []);
          this.resultUp = false;
        }
      },
      onTacks: (at) => this.mailbox.send(H2C.TACKS, tacksPayload(at)),
      onPull: (pct, towing) => this.mailbox.send(H2C.PULL, [pct, towing]),
      onRepair: (repair) => {
        // the service motorbike: a spare tube again without a flat
        if (this.lastRepair && this.lastRepair[1] === 0 && repair[1]! > 0 && repair[0] === 255 && this.lastRepair[0] === 255) this.options.toast?.('moto: a spare tube');
        this.lastRepair = repair;
        this.mailbox.send(H2C.REPAIR, repair);
      },
      onResult: (ids) => {
        this.mailbox.send(H2C.RESULT, [Math.min(ids.length, 26), ...ids.slice(0, 26).map((id) => (id === this.client.id ? 0 : id))]);
        const cup = this.client.cup ? this.cupScore : null;
        if (cup) {
          if (ids[0]) this.wins.set(ids[0], (this.wins.get(ids[0]) ?? 0) + 1);
          this.mailbox.send(H2C.PANEL, panelPayload([...cupResultLines([`race ${cup.round}/${cup.races}`], ids, this.client.id, this.nameOf, (id, i) => this.racePoints.get(id) ?? CUP.points[i] ?? 0), ...this.primeLines()], 30));
          this.standingsAt = this.now() + CUP.resultS * 1000;
        } else {
          // the order shortened so the sprint and climb lines still fit
          const primes = this.primeLines();
          this.mailbox.send(H2C.PANEL, panelPayload([...resultLines(ids, this.client.id, this.nameOf, PANEL_LINES - primes.length), ...primes]));
        }
        this.resultUp = true;
      },
      onCup: (cup) => {
        const before = new Map(this.cupScore?.standings ?? []);
        this.racePoints = new Map(cup.standings.map(([id, p]) => [id, p - (before.get(id) ?? 0)]));
        this.cupScore = cup;
        this.badges = badgesOf(cup.standings, this.cupPrimes.leaders(), cup.white);
      },
      onPrime: (type, id, place, points) => {
        this.primes.add(type, id, points);
        if (this.client.cup) this.cupPrimes.add(type, id, points);
        const t = primeToast(type, id, place, points, this.client.id, this.nameOf);
        if (t) this.options.toast?.(t);
      },
      onTrack: (route) => {
        if (this.cupOver) return;
        this.mailbox.send(H2C.PANEL, []);
        this.resultUp = false;
        this.standingsAt = null;
        this.mailbox.send(H2C.TRACK, [route]);
        if (route === 0) {
          this.cupOver = true;
          this.client.leave();
        }
      },
    }, this.now);
  }

  /** The race's sprint and climb winners. */
  private primeLines(): string[] {
    return primeLines(this.primes.leaders(), this.client.id, this.nameOf);
  }

  private readonly nameOf = (id: number): string => this.client.peers.get(id)?.name.toLowerCase() ?? '?';

  /** CRIT room: phase and your effects (0 elsewhere). */
  get racePhase(): number { return this.client.status === NetStatus.JOINED ? this.client.race?.[0] ?? 0 : 0; }
  get raceFx(): number { return this.client.status === NetStatus.JOINED ? this.client.race?.[7] ?? 0 : 0; }
  /** CRIT room fairness REAL (the room's rule) */
  get raceReal(): boolean { return this.client.status === NetStatus.JOINED && this.client.real; }

  /** C2H.ROOM from the cart. */
  handle(payload: number[]): void {
    const [action, route = 1, pub = 0, jersey = 0] = payload;
    if (action === RoomAction.JOIN) {
      const code = String.fromCharCode(...payload.slice(4)).toUpperCase().trim();
      if (code === this.invite) this.invite = null;
      this.cupOver = false;
      this.cupScore = null;
      this.cupPrimes = new PrimeTally();
      this.badges = new Map();
      this.wins = new Map();
      this.client.join({ code, route, public: (pub & 1) === 1, real: (pub & 2) === 2, cup: (pub & 8) === 8, quick: (pub & 32) === 32, jersey, name: this.options.name() });
    } else if (action === RoomAction.LEAVE) {
      this.client.leave();
    } else if (action === RoomAction.LOBBY) {
      void this.sendLobby();
    }
  }

  /** A cart said hello: the menu and summary carts end a group ride; the menu gets the invite. */
  hello(isRideCart: boolean, isMenu: boolean): void {
    if (!isRideCart) this.client.leave();
    if (isMenu && this.invite) this.mailbox.send(H2C.ROOM, [NetStatus.INVITE, 0, 0, ...encodeText(this.invite, 6)]);
    else this.sendStatus();
  }

  tick(now: number, me: MyState): void {
    const g = this.gpio;
    const c = this.client;
    // cup rooms: from the race result to the standings
    if (this.standingsAt !== null && now >= this.standingsAt && this.cupScore) {
      this.standingsAt = null;
      const cup = this.cupScore;
      const place = cup.standings.findIndex(([id]) => id === c.id) + 1;
      const jerseys = jerseyLines(cup.standings, this.cupPrimes.leaders(), cup.white, cup.over ? this.wins : null, c.id, this.nameOf);
      this.mailbox.send(H2C.PANEL, panelPayload([...cupStandingsLines(cupHead(cup.round, cup.races, cup.over, place), cup.standings, c.id, this.nameOf), ...jerseys], 30));
    }
    g[PIN.NET] = c.status;
    g[PIN.PEERS] = Math.min(c.peers.size, 255);
    const myM = readDistanceM(g);
    const near: { peer: Peer; rel: number }[] = [];
    for (const peer of c.peers.values()) {
      const d = c.distanceOf(peer, now);
      if (d !== null) near.push({ peer, rel: d - myM });
    }
    near.sort((a, b) => Math.abs(a.rel) - Math.abs(b.rel));
    for (let i = 0; i < RIDER_SLOTS; i++) {
      const at = PIN.RIDERS + i * RIDER_BYTES;
      const n = near[i];
      if (!n) { g[at] = 0; continue; }
      g[at] = n.peer.id;
      g[at + 1] = slotJersey(n.peer.jersey, laneOfFlags(n.peer.state?.flags ?? 0));
      writeS16(g, at + 2, n.rel * 10);
      g[at + 4] = this.badges.get(n.peer.id) ?? 0;
      g[at + 5] = Math.min(127, Math.round((n.peer.state?.cadenceRpm ?? 0) / 2)) | ((n.peer.state?.flags ?? 0) & StateFlag.PAUSED ? RiderFlag.PAUSED : 0);
    }
    const riding = me.scene === Scene.RIDING;
    // race rooms: slipstream by lane (full on yours, half from the next)
    const myLane = cartLane(g);
    const rolling = near.filter((n) => !((n.peer.state?.flags ?? 0) & StateFlag.PAUSED));
    this.draft = riding ? draftFactor(rolling.map((n) => n.rel), rolling.map((n) => laneWeight(laneOfFlags(n.peer.state?.flags ?? 0), myLane))) : 0;
    if ((riding || me.scene === Scene.PAUSED) && now - this.lastSent >= SEND_EVERY_MS) {
      this.lastSent = now;
      c.sendState({
        distanceM: myM,
        speedKmh: riding ? me.speedKmh : 0,
        powerW: riding ? me.powerW : 0,
        heartRate: me.heartRate,
        cadenceRpm: riding ? me.cadenceRpm : 0,
        wattsPerKg: riding && me.riderKg ? me.powerW / me.riderKg : 0,
        flags: (riding ? 0 : StateFlag.PAUSED) | laneFlags(myLane) | (riding && me.ftpW ? effortFlags(me.powerW / me.ftpW) : 0),
      });
    }
  }

  private sendStatus(): void {
    const c = this.client;
    this.mailbox.send(H2C.ROOM, [c.status, c.route, c.id, ...encodeText(c.code, 6)]);
    if (c.status === 2) this.options.onJoin?.(c.code, c.route);
  }

  private peerChanged(peer: Peer, joined: boolean): void {
    if (joined) this.mailbox.send(H2C.RIDER, [peer.id, peer.jersey, ...encodeText(peer.name, 8)]);
    // people only: race bots (ids 200+) come and go quietly
    if (this.client.status === NetStatus.JOINED && peer.id < 200) this.options.toast?.(`${peer.name} ${joined ? 'joined' : 'left'}`);
  }

  private async sendLobby(): Promise<void> {
    let rooms: LobbyRoom[] = [];
    let schedule: Schedule | null = null;
    try {
      [rooms, schedule] = await Promise.all([this.options.lobby?.() ?? [], this.options.schedule?.() ?? null]);
    } catch {
      rooms = [];
    }
    const events = upcomingEvents(schedule, (this.options.clock ?? Date.now)(), this.options.pen?.() ?? 'D');
    const ev = [events.length];
    // names in capitals: the menu's own font draws A-Z
    const caps = (s: string) => [...s.toUpperCase().padEnd(16, ' ').slice(0, 16)].map((c) => (c.charCodeAt(0) < 127 ? c.charCodeAt(0) : 63));
    for (const e of events) ev.push(e.route, e.minutes, ...encodeText(e.code, 6), ...caps(e.name));
    this.mailbox.send(H2C.EVENTS, ev);
    // event rooms show as events, not twice
    const list = rooms.filter((r) => !events.some((e) => e.code === r.code)).slice(0, 6);
    const bytes = [list.length];
    for (const r of list) bytes.push(r.route, Math.min(r.riders, 255), ...encodeText(r.code.padEnd(6, ' '), 6));
    this.mailbox.send(H2C.LOBBY, bytes);
  }
}
