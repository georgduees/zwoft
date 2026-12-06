// Group ride on the host side: turns the cart's ROOM messages into room
// actions, sends our state ~5 times a second, writes the nearest riders
// into the GPIO rider slots and works out the slipstream for the physics.

import { StateFlag } from '../../server/protocol.mjs';
import { writeS16 } from '../bridge/live';
import { H2C, NetStatus, PIN, RIDER_BYTES, RIDER_SLOTS, RiderFlag, RoomAction, Scene, type Gpio } from '../bridge/layout';
import { encodeText, type Mailbox } from '../bridge/mailbox';
import { draftFactor } from '../physics/draft';
import { RoomClient, type Peer } from '../net/room-client';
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
  private readonly now: () => number;

  constructor(private readonly gpio: Gpio, private readonly mailbox: Mailbox, private readonly options: GroupOptions) {
    this.now = options.now ?? (() => performance.now());
    this.invite = options.invite ?? null;
    this.client = new RoomClient(options.transport, {
      onStatus: () => this.sendStatus(),
      onPeer: (peer, joined) => this.peerChanged(peer, joined),
      // CRIT rooms: the server referees; the cart gets the same messages as against bots
      onRace: (race) => this.mailbox.send(H2C.RACE, race),
      onTacks: (at) => this.mailbox.send(H2C.TACKS, tacksPayload(at)),
      onResult: (ids) => this.mailbox.send(H2C.RESULT, [Math.min(ids.length, 26), ...ids.slice(0, 26).map((id) => (id === this.client.id ? 0 : id))]),
    }, this.now);
  }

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
      this.client.join({ code, route, public: (pub & 1) === 1, real: (pub & 2) === 2, jersey, name: this.options.name() });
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
      g[at + 1] = n.peer.jersey;
      writeS16(g, at + 2, n.rel * 10);
      g[at + 4] = Math.min(255, Math.round((n.peer.state?.wattsPerKg ?? 0) * 10));
      g[at + 5] = Math.min(127, Math.round((n.peer.state?.cadenceRpm ?? 0) / 2)) | ((n.peer.state?.flags ?? 0) & StateFlag.PAUSED ? RiderFlag.PAUSED : 0);
    }
    const riding = me.scene === Scene.RIDING;
    this.draft = riding ? draftFactor(near.filter((n) => !((n.peer.state?.flags ?? 0) & StateFlag.PAUSED)).map((n) => n.rel)) : 0;
    if ((riding || me.scene === Scene.PAUSED) && now - this.lastSent >= SEND_EVERY_MS) {
      this.lastSent = now;
      c.sendState({
        distanceM: myM,
        speedKmh: riding ? me.speedKmh : 0,
        powerW: riding ? me.powerW : 0,
        heartRate: me.heartRate,
        cadenceRpm: riding ? me.cadenceRpm : 0,
        wattsPerKg: riding && me.riderKg ? me.powerW / me.riderKg : 0,
        flags: riding ? 0 : StateFlag.PAUSED,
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
    try {
      rooms = (await this.options.lobby?.()) ?? [];
    } catch {
      rooms = [];
    }
    const list = rooms.slice(0, 6);
    const bytes = [list.length];
    for (const r of list) bytes.push(r.route, Math.min(r.riders, 255), ...encodeText(r.code.padEnd(6, ' '), 6));
    this.mailbox.send(H2C.LOBBY, bytes);
  }
}
