// The browser side of Zwoft: owns the device connections (kept alive with
// automatic reconnects), feeds live values into the GPIO pins, answers the
// cart's mailbox messages, merges Click buttons into PICO-8's input and
// drives the trainer from the cart's ride state. DOM-free so it can run in
// tests.

import {
  inRange, openSensor, pickDevice, type BluetoothLike, type Connection, type SensorKind, type TrainerConnection,
} from '../ble/devices';
import { openClick, pickClick, type ClickConnection } from '../ble/zwift-click';
import {
  cartLane,
  C2H, CartId, CritAction, CONTROLLER_KIND, Scene, CONTROLLER_SLOTS, DeviceState, H2C, H2C_STATES, HostFlag, NetStatus, PIN, PROTOCOL_VERSION, SENSOR_KINDS, type Gpio,
} from '../bridge/layout';
import { readRideState, readU16, writeSensors, writeU16, type LiveSensors } from '../bridge/live';
import { Mailbox, decodeText, encodeText, type Sender } from '../bridge/mailbox';
import { RaceHud } from './racehud';
import { ClimbCaller } from './climbs';
import { Coach } from './coach';
import { hrMaxOf } from '../record/effort';
import { ControllerInput } from './controller-input';
import { Link } from './link';
import { SensorHub } from './sensors';
import { TrainerControl } from './trainer-control';
import { gearRatio } from './gears';
import { DEFAULT_PROFILE, RidePhysics, type RiderProfile } from '../physics/ride';
import { LiveStats } from '../record/live-stats';
import { DemoRider } from './demo-rider';
import { routeEnv, windAt } from '../physics/route-env';
import { Recorder, SNAP_EVERY_S } from '../record/recorder';
import { GroupRide, readDistanceM, type GroupOptions } from './group';
import { FeedZone } from './feed';
import { Companions } from './companions';
import { SKILLS } from '../../server/crit-bots.mjs';
import { CritSession, ME, RACE_PROFILE, itemGrade, racePower } from './crit';
import { DRAFT_CAP, fxPower } from '../../server/crit-bots.mjs';
import { CRIT, Fx, Phase } from '../../server/crit.mjs';
import { Energy } from './energy';
import type { Ride } from '../record/ride';
import type { RideStore } from '../record/store';

export type DeviceStateValue = (typeof DeviceState)[keyof typeof DeviceState];

export interface DeviceInfo {
  state: DeviceStateValue;
  name: string;
  /** browser device id, when known */
  id?: string;
}

export interface HostOptions {
  mock?: boolean;
  /** ?debug=1: every cart prints its CPU load and memory */
  debug?: boolean;
  /** ?short=1, for trying things out: races against bots one lap, warm-up and result short */
  short?: boolean;
  /** called whenever a device state changes (start screen UI) */
  onDevices?: (devices: Record<SensorKind, DeviceInfo>, controllers: DeviceInfo[]) => void;
  /** PICO-8 button array (window.pico8_buttons); controller buttons are merged into player 0 */
  buttons?: number[];
  /** a Click pod reported that it must be unlocked in the Zwift app first */
  onControllerLocked?: () => void;
  /** the browser's device chooser closed (give the cart its keyboard focus back) */
  onChooserClosed?: () => void;
  /** a controller event (shift, lane, Y, Z) was produced */
  onInputEvent?: (code: number) => void;
  /** where rides are recorded; no recording without */
  store?: RideStore;
  /** the cart asked to export a finished ride */
  /** format 0 TCX, 1 FIT (download), 2 Strava (upload) */
  onExport?: (ride: Ride, format: number) => void;
  /** wall clock for recordings, injectable for tests */
  clock?: () => number;
  /** the cart stands still though its pins say riding: the page is hidden or the PICO-8 player paused */
  asleep?: () => boolean;
  /** the cart asked for a screenshot */
  onScreenshot?: () => void;
  log?: (message: string, error?: unknown) => void;
  /** clock, injectable for tests */
  now?: () => number;
  /** group rides (AUSFAHRT); without, ROOM messages are ignored */
  group?: GroupOptions;
  /** simulated companions in solo rides (default on) */
  companions?: boolean;
  /** remembers paired sensors so restore() reconnects them after a reload */
  paired?: Pick<Storage, 'getItem' | 'setItem'>;
  /** keeps what rides teach across visits: the max heart rate for the effort (RPE) */
  memory?: Pick<Storage, 'getItem' | 'setItem'>;
}

const PAIRED_KEY = 'zwoft.paired';
const HR_PEAK_KEY = 'zwoft.hrPeak';

const NONE: DeviceInfo = { state: DeviceState.NONE, name: '' };

/** What V (or the Click's Z) does with an item (by Item), as a toast of at most 31 characters. */
export const ITEM_HINTS: Record<number, string> = {
  1: 'turbo: x = 5 s +30% power',
  2: 'tacks: x = spikes behind you',
  3: 'shield: x = 8 s safe + repair',
  4: 'draft: x = 6 s slipstream',
  5: 'wind: x = headwind to leader',
};
/** each item's hint shows this often per visit */
export const ITEM_HINT_TIMES = 3;

export class Host {
  readonly hub = new SensorHub();
  readonly devices: Record<SensorKind, DeviceInfo> = { trainer: NONE, power: NONE, cadence: NONE, hr: NONE };
  readonly controllers: DeviceInfo[] = Array.from({ length: CONTROLLER_SLOTS }, () => NONE);
  readonly input = new ControllerInput();
  private readonly links: Partial<Record<SensorKind, Link<Connection>>> = {};
  private readonly clickLinks: (Link<ClickConnection> | undefined)[] = [];
  private readonly clickIds: (string | undefined)[] = [];
  private readonly mailbox: Mailbox;
  /** the feed zone in races (yours alone) */
  readonly feed = new FeedZone();
  /** the race's last REPAIR state; held back while the musette is in reach */
  private lastRepair: number[] | null = null;
  /** what the race (against bots or the room) sends the cart passes here */
  private readonly raceBox: Sender = {
    send: (type, payload) => {
      if (type === H2C.RACE) this.itemHint(payload?.[6] ?? 0);
      if (type === H2C.RACE || type === H2C.PULL || type === H2C.TACKS) this.sendHud(type === H2C.RACE ? 'race' : type === H2C.PULL ? 'pull' : 'tacks', payload ?? []);
      if (type === H2C.REPAIR) {
        this.lastRepair = payload ?? [];
        if (this.feed.active) return;
        this.sendRepair(payload ?? []);
        return;
      }
      this.mailbox.send(type, payload);
    },
  };
  /** says when a climb comes up and when you are over it */
  private readonly climbs = new ClimbCaller();
  /** first-race tips, until the rider has done each once */
  private readonly coach: Coach;
  /** the race cart's text HUD, written here from the race messages */
  private readonly hud: RaceHud;
  /** what the trainer gets (grade, surface, wind); readable for tests and the debug page */
  readonly control = new TrainerControl();
  private readonly now: () => number;
  private appliedBits = 0;
  readonly physics = new RidePhysics();
  profile: RiderProfile = { ...DEFAULT_PROFILE };
  private lastTick: number | null = null;
  readonly recorder: Recorder | null;
  /** this ride's numbers for the HUD (H2C.STATS once a ridden second) */
  stats = new LiveStats();
  private statsDue = 0;
  private statsUpM = 0;
  /** fills in power, cadence and heart rate no sensor delivers while riding */
  readonly demo = new DemoRider();
  private demoAt: number | null = null;
  /** the route ridden (PROFILE), for its surface and wind */
  private route = 0;
  /** wind direction last announced: 1 head, -1 tail, 0 none */
  private windSign = 0;
  readonly group: GroupRide | null;
  readonly companions: Companions;
  readonly crit: CritSession;
  private wantCompanions = false;
  /** when the ride cart said hello: companions wait a moment for a CRIT start */
  private rideHelloAt = 0;
  /** the rider's COMPANIONS setting (PROFILE) */
  private companionsOn = true;
  /** the rider's ITEM FX setting: CRIT effects on the trainer */
  private itemFx = true;
  /** last CRIT lap marked in the recording */
  private lapMark = '';
  /** ENERGY in races (yours alone): reset at every countdown */
  readonly energy = new Energy();
  private energyPhase = 0;
  private energySent = '';
  private greetedMenu = false;
  private tickCount = 0;

  constructor(
    private readonly gpio: Gpio,
    private readonly bluetooth: BluetoothLike | undefined,
    private readonly options: HostOptions = {},
  ) {
    this.mailbox = new Mailbox(gpio, PIN.H2C, PIN.C2H, H2C_STATES);
    this.group = options.group ? new GroupRide(gpio, this.raceBox, { toast: (t) => this.toast(t), now: options.now, ...options.group }) : null;
    this.companions = new Companions(gpio, this.mailbox);
    this.hud = new RaceHud(() => this.now());
    this.crit = new CritSession(gpio, this.raceBox, (t) => this.toast(t));
    this.coach = new Coach(options.memory);
    if (options.short) {
      this.crit.short = true;
      CRIT.warmupS = 3;
      CRIT.resultS = 4;
    }
    this.now = options.now ?? (() => performance.now());
    this.control.difficultyPct = this.profile.difficultyPct;
    this.recorder = options.store
      ? new Recorder(options.store, options.clock, (error) => this.saveFailed(error))
      : null;
  }

  /** The rider hears it once a ride, and again when the finished ride is not saved (export still works). */
  private saveFailed(error: unknown): void {
    this.options.log?.('saving the ride failed', error);
    const ride = this.recorder?.ride ?? null;
    if (ride && ride.id === this.unsavedRide) return;
    this.unsavedRide = ride?.id ?? '';
    this.toast(ride ? 'saving failed: storage full?' : 'ride not saved: export it now');
  }
  private unsavedRide = '';

  get hasBluetooth(): boolean {
    return Boolean(this.bluetooth);
  }

  start(): void {
    this.gpio[PIN.VERSION] = PROTOCOL_VERSION;
    this.mailbox.sync();
  }

  /** Call ~60 times per second. */
  tick(now: number): void {
    const g = this.gpio;
    this.tickCount = (this.tickCount + 1) & 0xff;
    g[PIN.HOST_TICK] = this.tickCount;
    g[PIN.FLAGS] = this.flags(now);
    writeSensors(g, this.sensors(now));
    for (const message of this.mailbox.poll()) this.handle(message.type, message.payload);
    this.applyButtons();
    this.ride(now);
    for (const event of this.input.takeEvents(now)) {
      this.mailbox.send(H2C.INPUT, [event]);
      this.options.onInputEvent?.(event);
    }
    this.driveTrainer(now);
  }

  /**
   * Merges controller buttons into PICO-8 player 0. Bits set earlier are
   * removed first, so touch and gamepad input are kept. Also call this right
   * after the player's own gamepad polling, which rewrites the array.
   */
  applyButtons(): void {
    const buttons = this.options.buttons;
    if (!buttons) return;
    const bits = this.input.bits();
    buttons[0] = ((buttons[0] ?? 0) & ~this.appliedBits) | bits;
    this.appliedBits = bits;
  }

  /** A new item in hand: what V does with it, the first times each (races against bots and rooms). */
  private itemHint(item: number): void {
    if (item && item !== this.heldItem) {
      const seen = this.itemHints.get(item) ?? 0;
      if (seen < ITEM_HINT_TIMES && ITEM_HINTS[item]) this.toast(ITEM_HINTS[item]!);
      this.itemHints.set(item, seen + 1);
    }
    this.heldItem = item;
  }
  private heldItem = 0;
  private readonly itemHints = new Map<number, number>();

  toast(text: string): void {
    this.mailbox.send(H2C.TOAST, encodeText(text, 31));
  }

  // ---- sensors ----

  /**
   * Reconnects the sensors paired before the last reload, without the
   * chooser (Chrome's getDevices). Sensors out of range stay unpaired,
   * silently: the rider pairs them by hand.
   */
  async restore(): Promise<void> {
    const ids = this.paired();
    const getDevices = this.bluetooth?.getDevices;
    if (!getDevices || Object.keys(ids).length === 0) return;
    let known: BluetoothDevice[];
    try {
      known = await getDevices.call(this.bluetooth);
    } catch (error) {
      this.options.log?.('getDevices failed', error);
      return;
    }
    await Promise.all(SENSOR_KINDS.map(async (kind) => {
      const device = known.find((d) => d.id === ids[kind]);
      if (!device || this.links[kind]) return;
      this.setDevice(kind, DeviceState.CONNECTING, device.name ?? kind, device.id);
      const awake = await inRange(device);
      if (this.links[kind]) return; // paired by hand meanwhile
      if (awake) await this.connect(kind, device);
      else this.setDevice(kind, DeviceState.NONE, '');
    }));
  }

  private paired(): Partial<Record<SensorKind, string>> {
    try {
      return JSON.parse(this.options.paired?.getItem(PAIRED_KEY) ?? '{}') as Partial<Record<SensorKind, string>>;
    } catch {
      return {};
    }
  }

  private remember(kind: SensorKind, id: string | undefined): void {
    const store = this.options.paired;
    if (!store) return;
    const ids = this.paired();
    if (id) ids[kind] = id;
    else delete ids[kind];
    store.setItem(PAIRED_KEY, JSON.stringify(ids));
  }

  /**
   * Connects a sensor and keeps it connected. Without `known` it opens the
   * chooser (needs a user gesture).
   */
  async connect(kind: SensorKind, known?: BluetoothDevice): Promise<void> {
    const bluetooth = this.bluetooth;
    if (!bluetooth) {
      this.toast('no web bluetooth here');
      return;
    }
    this.stopSensor(kind);
    this.setDevice(kind, DeviceState.CONNECTING, known?.name ?? '');
    const device = known ?? await this.choose(() => pickDevice(kind, bluetooth), (state) => {
      // a remembered sensor may have come back (restore) behind the open chooser
      if (!this.links[kind]) this.setDevice(kind, state, '');
    });
    if (!device) return;
    const link = new Link<Connection>(
      (onDrop) => openSensor(kind, device, (data) => this.hub.push(kind, data, this.now()), onDrop),
      {
        up: (connection, again) => {
          if (kind === 'trainer') {
            this.control.reset();
            this.commanding = null;
          }
          this.setDevice(kind, DeviceState.CONNECTED, connection.name, connection.deviceId);
          if (again) this.toast(`${kind} back`);
          else this.remember(kind, device.id);
        },
        down: () => {
          this.hub.drop(kind);
          this.setDevice(kind, DeviceState.CONNECTING, device.name ?? kind, device.id);
          this.toast(`${kind} lost, reconnecting`);
        },
      },
    );
    this.links[kind]?.stop();
    this.links[kind] = link;
    try {
      await link.start();
    } catch (error) {
      if (this.links[kind] === link) delete this.links[kind];
      // a remembered sensor that does not answer: back to unpaired, no alarm
      if (known) {
        this.options.log?.(`reconnecting ${kind} failed`, error);
        this.setDevice(kind, DeviceState.NONE, '');
        return;
      }
      this.failed(`connecting ${kind} failed`, error, `${kind} failed`, (state) => this.setDevice(kind, state, ''));
    }
  }

  disconnect(kind: SensorKind): void {
    this.stopSensor(kind);
    this.remember(kind, undefined);
    this.setDevice(kind, DeviceState.NONE, '');
  }

  private stopSensor(kind: SensorKind): void {
    this.links[kind]?.stop();
    delete this.links[kind];
    this.hub.drop(kind);
  }

  private connection(kind: SensorKind): Connection | null {
    return this.links[kind]?.connection ?? null;
  }

  // ---- Zwift Click pods ----

  /** Connects the next free Click pod (opens the chooser; needs a user gesture). */
  async connectController(): Promise<void> {
    const bluetooth = this.bluetooth;
    if (!bluetooth) {
      this.toast('no web bluetooth here');
      return;
    }
    const slot = this.controllers.findIndex((c) => c.state === DeviceState.NONE || c.state === DeviceState.ERROR);
    if (slot < 0) {
      this.toast('both pods connected');
      return;
    }
    this.setController(slot, DeviceState.CONNECTING, '');
    const device = await this.choose(() => pickClick(bluetooth), (state) => this.setController(slot, state, ''));
    if (!device) return;
    // the same pod chosen again: keep a single link per pod
    const duplicate = this.clickIds.findIndex((id, i) => i !== slot && id === device.id);
    if (duplicate >= 0) this.disconnectController(duplicate);
    const link = new Link<ClickConnection>(
      (onDrop) => openClick(
        device,
        (buttons) => this.input.update(slot, buttons, this.now()),
        onDrop,
        () => {
          this.toast('click locked: see start page');
          this.options.onControllerLocked?.();
        },
      ),
      {
        up: (click, again) => {
          this.setController(slot, DeviceState.CONNECTED, click.name, click.deviceId);
          if (again) this.toast('controller back');
        },
        down: () => {
          // a sleeping pod must not leave a button stuck
          this.input.clear(slot, this.now());
          this.setController(slot, DeviceState.CONNECTING, device.name ?? 'click', device.id);
        },
      },
    );
    this.clickLinks[slot] = link;
    this.clickIds[slot] = device.id;
    try {
      await link.start();
    } catch (error) {
      if (this.clickLinks[slot] === link) {
        this.clickLinks[slot] = undefined;
        this.clickIds[slot] = undefined;
      }
      this.failed('connecting controller failed', error, 'controller failed', (state) => this.setController(slot, state, ''));
    }
  }

  disconnectController(slot: number): void {
    this.clickLinks[slot]?.stop();
    this.clickLinks[slot] = undefined;
    this.clickIds[slot] = undefined;
    this.input.clear(slot, this.now());
    this.setController(slot, DeviceState.NONE, '');
  }

  // ---- shared ----

  /** Runs a device chooser; returns null (and resets the state) when it was cancelled or failed. */
  private async choose(
    pick: () => Promise<BluetoothDevice>,
    setState: (state: DeviceStateValue) => void,
  ): Promise<BluetoothDevice | null> {
    try {
      return await pick();
    } catch (error) {
      this.failed('device chooser failed', error, 'pairing failed', setState);
      return null;
    } finally {
      this.options.onChooserClosed?.();
    }
  }

  private failed(log: string, error: unknown, toast: string, setState: (state: DeviceStateValue) => void): void {
    const name = (error as Error).name;
    if (name === 'NotFoundError') {
      setState(DeviceState.NONE); // chooser cancelled
      return;
    }
    this.options.log?.(log, error);
    setState(DeviceState.ERROR);
    this.toast(name === 'SecurityError' ? 'blocked: press again' : toast);
  }

  private setDevice(kind: SensorKind, state: DeviceStateValue, name: string, id?: string): void {
    this.devices[kind] = { state, name, id };
    this.sendDevice(SENSOR_KINDS.indexOf(kind), this.devices[kind]);
    this.options.onDevices?.(this.devices, this.controllers);
  }

  private setController(slot: number, state: DeviceStateValue, name: string, id?: string): void {
    this.controllers[slot] = { state, name, id };
    this.sendDevice(CONTROLLER_KIND + slot, { state, name });
    this.options.onDevices?.(this.devices, this.controllers);
  }

  private sendDevice(kind: number, { state, name }: DeviceInfo): void {
    this.mailbox.send(H2C.DEVICE, [kind, state, ...encodeText(name, 20)]);
  }

  private flags(now: number): number {
    let f = 0;
    if (this.connection('trainer')) f |= HostFlag.TRAINER | HostFlag.TRAINER_CONTROL;
    if (this.connection('power')) f |= HostFlag.POWER_METER;
    if (this.connection('cadence')) f |= HostFlag.CADENCE_SENSOR;
    if (this.hub.current('heartRate', now) !== undefined) f |= HostFlag.HEART_RATE;
    if (this.options.mock) f |= HostFlag.MOCK;
    if (this.clickLinks.some((l) => l?.connection)) f |= HostFlag.CONTROLLER;
    if (this.draft > 0.05) f |= HostFlag.DRAFT;
    return f;
  }

  private handle(type: number, payload: number[]): void {
    const kindIndex = payload[0] ?? -1;
    const kind = SENSOR_KINDS[kindIndex];
    switch (type) {
      case C2H.HELLO: {
        // the menu cart opens the device page on the first boot of a visit
        const first = payload[0] === CartId.MENU && !this.greetedMenu;
        if (payload[0] === CartId.MENU) this.greetedMenu = true;
        this.mailbox.send(H2C.HELLO, [PROTOCOL_VERSION, first ? 1 : 0]);
        if (this.options.debug) this.mailbox.send(H2C.DEBUG, [1]);
        SENSOR_KINDS.forEach((k, i) => { if (this.devices[k].state !== DeviceState.NONE) this.sendDevice(i, this.devices[k]); });
        this.controllers.forEach((c, slot) => { if (c.state !== DeviceState.NONE) this.sendDevice(CONTROLLER_KIND + slot, c); });
        // the ride and the race cart both ride (the race cart: crit and race rooms)
        this.group?.hello(payload[0] === CartId.RIDE || payload[0] === CartId.RACE, payload[0] === CartId.MENU);
        // companions join a new solo ride once it rolls
        this.wantCompanions = payload[0] === CartId.RIDE && this.options.companions !== false;
        this.rideHelloAt = this.now();
        if (payload[0] === CartId.RIDE || payload[0] === CartId.RACE) this.resetStats();
        this.hud.reset();
        if (payload[0] === CartId.SUMMARY) {
          this.learnHrPeak(); // now: often the page closes after this ride
          this.mailbox.send(H2C.CHART, this.stats.chart());
          // a race against bots: who stood on the podium
          if (this.crit.podium.length) this.mailbox.send(H2C.PODIUM, encodeText(this.crit.podium.join(','), 40));
        }
        this.companions.stop();
        this.crit.stop();
        break;
      }
      case C2H.CONNECT:
        if (kind) void this.connect(kind);
        else if (kindIndex >= CONTROLLER_KIND) void this.connectController();
        break;
      case C2H.DISCONNECT:
        if (kind) this.disconnect(kind);
        else if (kindIndex >= CONTROLLER_KIND) this.disconnectController(kindIndex - CONTROLLER_KIND);
        break;
      case C2H.CRIT:
        if (payload[0] === CritAction.START || payload[0] === CritAction.CUP) {
          this.companions.stop();
          this.itemFx = payload[1] !== 0;
          this.crit.start(this.itemFx, payload[2] === 1, SKILLS[payload[3] ?? 1] ?? 'NORMAL', payload[0] === CritAction.CUP ? payload[4] ?? 0 : null, this.route);
        } else if (payload[0] === CritAction.USE) {
          // no item in hand: a BOOST, paid with a third of the energy bar
          const boost = !this.heldItem;
          const running = (this.raceFx & Fx.BOOST) !== 0;
          if (boost && (this.racePhase !== Phase.RACE || running || !this.energy.boost())) {
            if (this.racePhase === Phase.RACE && !running) this.toast('boost: needs 1/3 energy');
          } else {
            if (boost) this.coach.learn('boost');
            if (this.crit.active) this.crit.use();
            else this.group?.client.use();
          }
        }
        // timing presses: the prompt shows how each went
        if (payload[0] === CritAction.PUMP || payload[0] === CritAction.THROW) this.sendHudNow(this.hud.stroke(payload[1] ?? 0));
        if (payload[0] === CritAction.THROW && this.feed.active) this.grab(payload[1] ?? 0);
        else if (payload[0] === CritAction.PUMP || payload[0] === CritAction.THROW) {
          const action = payload[0] === CritAction.PUMP ? 1 : 2;
          if (this.crit.active) this.crit.repairAction(action, payload[1] ?? 0);
          else this.group?.client.use(action, payload[1] ?? 0);
        }
        else if (payload[0] === CritAction.PUSH) {
          if (this.crit.active) this.crit.push();
          else this.group?.client.use(3);
        }
        else if (payload[0] === CritAction.EAT) this.drink();
        else if (payload[0] === CritAction.STOP) this.crit.stop();
        else if (payload[0] === CritAction.FX) this.itemFx = payload[1] !== 0;
        break;
      case C2H.PROFILE: {
        const [kg, cm, bike, difficulty, ftp, snap, companions, route] = payload;
        this.route = route ?? 0;
        this.windSign = 0;
        if (kg && cm !== undefined && bike && difficulty !== undefined) {
          this.setProfile({ riderKg: kg, heightCm: cm + 100, bikeKg: bike, difficultyPct: difficulty, ftpW: ftp ? ftp * 5 : this.profile.ftpW });
        }
        if (this.recorder) this.recorder.snapEveryS = SNAP_EVERY_S[snap ?? 0] ?? 0;
        this.companionsOn = companions !== 0;
        if (!this.companionsOn) this.companions.stop();
        this.recorder?.setTitle(decodeText(payload.slice(8)).toUpperCase().trim());
        break;
      }
      case C2H.EXPORT: {
        const ride = this.recorder?.last;
        if (ride) this.options.onExport?.(ride, payload[0] ?? 0);
        else this.toast('no ride to export');
        break;
      }
      case C2H.ROOM:
        this.group?.handle(payload);
        break;
      case C2H.SCREENSHOT:
        this.options.onScreenshot?.();
        break;
      default:
        this.options.log?.(`unknown cart message ${type}`);
    }
  }

  /** CRIT phase (against bots or in a race room), 0 = no race */
  private get racePhase(): number { return this.crit.active ? this.crit.phase : this.group?.racePhase ?? 0; }
  private get raceFx(): number { return this.crit.active ? this.crit.fx : this.group?.raceFx ?? 0; }
  /** CRIT fairness REAL: own body and watts; else ARCADE */
  private get raceReal(): boolean { return this.crit.active ? this.crit.real : this.group?.raceReal ?? false; }
  private get raceLap(): number { return this.crit.active ? this.crit.race?.lapOf(0) ?? 0 : this.group?.client.race?.[2] ?? 0; }

  /** drag saved in the slipstream of companions or group riders */
  private get draft(): number {
    if (this.crit.active) return this.crit.draft;
    if (this.raceFx & Fx.DRAFT) return DRAFT_CAP;
    return this.companions.active ? this.companions.draft : this.group?.draft ?? 0;
  }

  setProfile(profile: RiderProfile): void {
    this.profile = profile;
    this.control.difficultyPct = profile.difficultyPct;
    this.crit.ftpW = profile.ftpW;
  }

  /**
   * Virtual rider speed: physics from the power the cart rides with; with a
   * cadence sensor but no power source, wheel speed from cadence and gear.
   * Zero when not riding.
   */
  private ride(now: number): void {
    const dt = this.lastTick === null ? 0 : Math.min((now - this.lastTick) / 1000, 0.25);
    this.lastTick = now;
    const state = readRideState(this.gpio);
    // a cart that stands still leaves its last watts and grade on the pins: for the game
    // that is a pause (the speed waits, the trainer keeps what it has)
    const asleep = state.scene === Scene.RIDING && (this.options.asleep?.() ?? false);
    const scene = asleep ? Scene.PAUSED : state.scene;
    if (asleep) {
      // nothing moves
    } else if (state.scene !== Scene.RIDING || this.racePhase === Phase.COUNTDOWN || (this.racePhase && this.raceFx & Fx.FLAT)) {
      // CRIT countdown: everybody stands on the line; a flat: you stand and fix it
      this.physics.stop();
    } else {
      this.stepWeather();
      // climbs: a message before one starts and at its top (any ride, any race)
      const climb = this.climbs.at(this.racePhase || this.crit.active ? this.raceRoute : this.route, readDistanceM(this.gpio));
      if (climb) this.toast(climb);
      const cadence = this.hub.current('cadenceRpm', now);
      const power = this.hub.current('powerW', now);
      if (power === undefined && cadence !== undefined && state.gear) {
        this.physics.fromCadence(cadence, gearRatio(state.gear), dt);
      } else {
        // cracked (ENERGY empty): the game counts at most 85 % FTP
        const raw = readU16(this.gpio, PIN.RIDER_POWER);
        const watts = this.racePhase === Phase.RACE ? this.energy.cap(raw, this.profile.ftpW) : raw;
        if (this.racePhase && this.raceReal) {
          // CRIT fairness REAL: your watts and body (W/kg decides), item effects
          this.physics.step(watts * fxPower(this.raceFx), state.gradePct, dt, this.profile, this.draft);
        } else if (this.racePhase) {
          // CRIT fairness ARCADE: power relative to your FTP, reference body, item effects
          this.physics.step(racePower(watts, this.profile) * fxPower(this.raceFx), state.gradePct, dt, RACE_PROFILE(this.profile), this.draft);
        } else {
          this.physics.step(watts, state.gradePct, dt, this.profile, this.draft, this.control.crr, this.control.windMps);
        }
      }
    }
    writeU16(this.gpio, PIN.RIDE_SPEED, Math.round(this.physics.speedMps * 3.6 * 100));
    if (scene === Scene.RIDING) this.stepStats(dt, state.gradePct, now);
    this.stepEnergy(dt, scene);
    this.group?.tick(now, {
      scene,
      speedKmh: this.physics.speedMps * 3.6,
      powerW: readU16(this.gpio, PIN.RIDER_POWER),
      heartRate: this.hub.current('heartRate', now) ?? 0,
      cadenceRpm: this.hub.current('cadenceRpm', now) ?? 0,
      riderKg: this.profile.riderKg,
      ftpW: this.profile.ftpW,
    });
    // companions only in solo rides; a room switches them off
    const solo = !this.group || this.group.client.status === NetStatus.OFF;
    if (!solo) this.companions.stop();
    else if (this.wantCompanions && this.companionsOn && !this.companions.active && !this.crit.active && scene === Scene.RIDING && now - this.rideHelloAt >= 1500) this.companions.start();
    this.companions.tick(dt, scene, state.gradePct, this.profile);
    // fixing a flat counts while you pedal (no cadence sensor: the cart's rider power)
    const cad = this.hub.current('cadenceRpm', now);
    this.crit.pedaling = cad !== undefined ? cad >= 20 : readU16(this.gpio, PIN.RIDER_POWER) > 20;
    this.crit.tick(dt, scene);
    // the race HUD: cup points and the effects' time left
    this.hud.me = { m: readDistanceM(this.gpio), lane: cartLane(this.gpio) ?? 1 };
    this.hud.cupPoints = this.crit.cup ? this.crit.cup.points.get(ME) ?? 0 : this.group?.cupPoints ?? null;
    this.hud.badges = (this.crit.active ? this.crit.badges.get(ME) : this.group?.myBadges) ?? 0;
    this.sendHud('tick');
    this.control.offsetPct = itemGrade(this.racePhase, this.raceFx, this.crit.active ? this.crit.itemFx : this.itemFx);
    const recorder = this.recorder;
    if (recorder) {
      // CRIT: a lap in the recording at the start, every lap and when the race ends
      const mark = this.racePhase === Phase.RACE ? `r${this.raceLap}` : this.racePhase === Phase.RESULT ? 'end' : '';
      if (mark !== this.lapMark) {
        if (mark && state.scene === Scene.RIDING) recorder.lap();
        this.lapMark = mark;
      }
      const finished = recorder.last;
      recorder.tick({
        scene: state.scene,
        asleep,
        gradePct: state.gradePct,
        gear: state.gear,
        powerW: readU16(this.gpio, PIN.RIDER_POWER),
        cadenceRpm: this.hub.current('cadenceRpm', now) ?? 0,
        heartRate: this.hub.current('heartRate', now) ?? 0,
        speedKmh: this.physics.speedMps * 3.6,
      }, this.profile);
      if (recorder.last !== finished) this.toast('ride saved');
    }
  }

  /**
   * The route's surface and wind for the physics and the trainer, solo and
   * in group rides (race bots ride without them); a toast when a long head-
   * or tailwind section starts.
   */
  private stepWeather(): void {
    const racing = !!this.racePhase || this.crit.active;
    const env = routeEnv(racing ? 0 : this.route);
    const wind = racing ? 0 : windAt(this.route, readDistanceM(this.gpio));
    this.control.crr = env.crr;
    this.control.windMps = wind;
    const sign = Math.abs(wind) >= Math.max(2, env.windMps * 0.7) ? Math.sign(wind) : 0;
    if (sign && sign !== this.windSign) this.toast(sign > 0 ? `headwind ${Math.round(wind * 3.6)} km/h` : `tailwind ${Math.round(-wind * 3.6)} km/h`);
    if (sign) this.windSign = sign;
  }

  /** The sensors for the cart; while riding, the demo rider fills the gaps. */
  private sensors(now: number): LiveSensors {
    const live = this.hub.live(now);
    const state = readRideState(this.gpio);
    if (state.scene !== Scene.RIDING) { this.demoAt = null; return live; }
    const dt = this.demoAt === null ? 0 : Math.min((now - this.demoAt) / 1000, 0.25);
    this.demoAt = now;
    const has = (k: 'powerW' | 'cadenceRpm' | 'heartRate') => this.hub.current(k, now) !== undefined;
    return this.demo.step(live, {
      speedKmh: this.physics.speedMps * 3.6,
      gear: state.gear,
      targetW: state.targetPowerW, // the cart sets one only in workouts
      ftpW: this.profile.ftpW,
      has: { power: has('powerW'), cadence: has('cadenceRpm'), heartRate: has('heartRate') },
    }, dt);
  }

  /** the highest 10 s heart rate of all rides (0: none yet), for the effort's max */
  get hrPeak(): number {
    return Math.max(this.learnedHrPeak, Number(this.options.memory?.getItem(HR_PEAK_KEY)) || 0);
  }
  private learnedHrPeak = 0;

  /** The ride teaches the max heart rate (a sensor's, never the demo's). */
  private learnHrPeak(): void {
    const peak = Math.round(this.stats.effort.hrPeak);
    if (peak > this.hrPeak) {
      this.learnedHrPeak = peak;
      this.options.memory?.setItem(HR_PEAK_KEY, String(peak));
    }
  }

  private resetStats(): void {
    this.learnHrPeak();
    this.demo.reset(this.profile.ftpW);
    this.stats = new LiveStats(hrMaxOf(this.hrPeak));
    this.statsDue = 0;
    this.statsUpM = 0;
  }

  /** One sample a ridden second into the stats, then H2C.STATS to the cart. */
  private stepStats(dt: number, gradePct: number, now: number): void {
    this.statsUpM += this.physics.speedMps * dt * gradePct / 100;
    this.statsDue += dt;
    if (this.statsDue < 1) return;
    this.statsDue -= 1;
    this.stats.add(readU16(this.gpio, PIN.RIDER_POWER), this.profile.ftpW, this.statsUpM, this.hub.current('heartRate', now) ?? 0);
    this.statsUpM = 0;
    this.mailbox.send(H2C.STATS, this.stats.payload());
    this.crit.effort(this.stats.effort.rpe);
    const tip = this.coach.step({
      racing: this.racePhase === Phase.RACE, lane: cartLane(this.gpio) ?? 1, draft: this.draft,
      energyPct: this.energy.pct, item: this.heldItem > 0,
    });
    if (tip) this.toast(tip);
  }

  /** ENERGY: full with fresh kit at every countdown, drains in the race, to the cart on change. */
  private stepEnergy(dt: number, scene: number): void {
    const phase = this.racePhase;
    if (phase !== this.energyPhase) {
      if (phase === Phase.COUNTDOWN) { this.energy.reset(); this.feed.reset(); this.coach.newRace(); }
      this.energyPhase = phase;
    }
    if (!phase) return;
    if (scene === Scene.RIDING && dt > 0) {
      this.energy.step(readU16(this.gpio, PIN.RIDER_POWER) / Math.max(50, this.profile.ftpW), dt, phase === Phase.RACE, this.draft > 0.05);
    }
    // the feed zone: the timing bar (REPAIR flag 2) while the musette is in reach
    const f = this.feed.update(phase, readDistanceM(this.gpio), this.raceRoute);
    if (f === 'open') this.sendRepair([255, this.lastRepair?.[1] ?? 1, 2]);
    else if (f) {
      this.sendRepair(this.lastRepair ?? [255, 1, 0]);
      if (f === 'missed') this.toast('musette missed');
    }
    const p = this.energy.payload();
    if (p.join() !== this.energySent) {
      this.energySent = p.join();
      this.mailbox.send(H2C.ENERGY, p);
      this.sendHud('energy', p);
    }
  }

  /** HUD to the race cart when a race message changed it (after the message itself). */
  /** REPAIR to the cart, and its prompt into the HUD text. */
  private sendRepair(payload: number[]): void {
    this.mailbox.send(H2C.REPAIR, payload);
    this.sendHud('repair', payload);
  }

  private sendHudNow(h: number[] | null): void {
    if (h) this.mailbox.send(H2C.HUD, h);
  }

  private sendHud(kind: 'race' | 'energy' | 'pull' | 'repair' | 'tacks' | 'tick', payload: number[] = []): void {
    const h = this.hud.see(kind, payload);
    if (h) this.mailbox.send(H2C.HUD, h);
  }

  /** The track raced now: against bots the referee's, in a room the room's. */
  private get raceRoute(): number { return this.crit.active ? this.crit.race?.trackNo ?? 0 : this.group?.client.route ?? 0; }

  /** A timing press at the feed zone: the musette (a bottle more) or nothing. */
  private grab(q: number): void {
    const hit = this.feed.grab(q, readDistanceM(this.gpio), this.raceRoute);
    this.sendRepair(this.lastRepair ?? [255, 1, 0]);
    if (!hit) { this.toast('musette dropped'); return; }
    this.toast(this.energy.refill() ? 'musette! +bottle' : 'musette: bottles full');
  }

  /** A bottle from the cart (+25 % energy), in the race only. */
  private drink(): void {
    if (this.racePhase !== Phase.RACE) return;
    this.coach.learn('drink');
    this.toast(this.energy.drink() ? `bottle: ${this.energy.bottles} left` : 'no bottles left');
  }

  private driveTrainer(now: number): void {
    const trainer = this.connection('trainer') as TrainerConnection | null;
    // one command at a time: a trainer that stops answering (5 s timeout each) must not
    // pile up old grades and ride them out later
    if (!trainer || this.commanding === trainer) return;
    const command = this.control.next(readRideState(this.gpio), now);
    if (!command) return;
    const sent = command.kind === 'power' ? trainer.setTargetPower(command.watts) : trainer.setGrade(command.gradePct, command.crr, command.windMps);
    this.commanding = trainer;
    const done = (ok: boolean) => {
      if (this.commanding !== trainer) return; // an answer from before a reconnect
      this.commanding = null;
      this.control.result(ok);
    };
    sent.then(() => done(true), (error: unknown) => {
      this.options.log?.('trainer command failed', error);
      done(false);
    });
  }
  /** the trainer connection that has a command unanswered */
  private commanding: TrainerConnection | null = null;
}
