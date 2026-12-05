// The browser side of Zwoft: owns the sensor connections, feeds live values
// into the GPIO pins, answers the cart's mailbox messages and drives the
// trainer from the cart's ride state. DOM-free so it can run in tests.

import { connectSensor, type BluetoothLike, type Connection, type SensorKind, type TrainerConnection } from '../ble/devices';
import { connectZwiftClick, type ClickConnection } from '../ble/zwift-click';
import {
  C2H, CONTROLLER_KIND, CONTROLLER_SLOTS, DeviceState, H2C, HostFlag, PIN, PROTOCOL_VERSION, SENSOR_KINDS, type Gpio,
} from '../bridge/layout';
import { ControllerInput } from './controller-input';
import { readRideState, writeSensors } from '../bridge/live';
import { Mailbox, encodeText } from '../bridge/mailbox';
import { SensorHub } from './sensors';
import { TrainerControl } from './trainer-control';

export type DeviceStateValue = (typeof DeviceState)[keyof typeof DeviceState];

export interface DeviceInfo {
  state: DeviceStateValue;
  name: string;
}

export interface HostOptions {
  mock?: boolean;
  /** called whenever a device state changes (start screen UI) */
  onDevices?: (devices: Record<SensorKind, DeviceInfo>, controllers: DeviceInfo[]) => void;
  /** PICO-8 button array (window.pico8_buttons); controller buttons are merged into player 0 */
  buttons?: number[];
  /** a Click pod reported that it must be unlocked in the Zwift app first */
  onControllerLocked?: () => void;
  /** the cart asked for a screenshot */
  onScreenshot?: () => void;
  log?: (message: string, error?: unknown) => void;
}

export class Host {
  readonly hub = new SensorHub();
  readonly devices: Record<SensorKind, DeviceInfo> = {
    trainer: { state: DeviceState.NONE, name: '' },
    power: { state: DeviceState.NONE, name: '' },
    cadence: { state: DeviceState.NONE, name: '' },
    hr: { state: DeviceState.NONE, name: '' },
  };
  readonly controllers: DeviceInfo[] = Array.from({ length: CONTROLLER_SLOTS }, () => ({ state: DeviceState.NONE, name: '' }));
  readonly input = new ControllerInput();
  private readonly clicks: (ClickConnection | undefined)[] = [];
  private appliedBits = 0;
  private readonly mailbox: Mailbox;
  private readonly control = new TrainerControl();
  private readonly connections: Partial<Record<SensorKind, Connection>> = {};
  private tickCount = 0;

  constructor(
    private readonly gpio: Gpio,
    private readonly bluetooth: BluetoothLike | undefined,
    private readonly options: HostOptions = {},
  ) {
    this.mailbox = new Mailbox(gpio, PIN.H2C, PIN.C2H);
  }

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
    writeSensors(g, this.hub.live(now));
    for (const message of this.mailbox.poll()) this.handle(message.type, message.payload);
    this.applyController(now);
    this.driveTrainer(now);
  }

  /** Connects the next free Click pod (opens the chooser; needs a user gesture). */
  async connectController(): Promise<void> {
    if (!this.bluetooth) {
      this.toast('no web bluetooth here');
      return;
    }
    const slot = this.controllers.findIndex((c) => c.state === DeviceState.NONE || c.state === DeviceState.ERROR);
    if (slot < 0) {
      this.toast('both pods connected');
      return;
    }
    this.setController(slot, DeviceState.CONNECTING, '');
    try {
      const click = await connectZwiftClick(
        this.bluetooth,
        (buttons) => this.input.update(slot, buttons, performance.now()),
        () => this.controllerLost(slot),
        () => {
          this.toast('click locked: see start page');
          this.options.onControllerLocked?.();
        },
      );
      this.clicks[slot] = click;
      this.setController(slot, DeviceState.CONNECTED, click.name);
    } catch (error) {
      const name = (error as Error).name;
      if (name === 'NotFoundError') {
        this.setController(slot, DeviceState.NONE, '');
      } else {
        this.options.log?.('connecting controller failed', error);
        this.setController(slot, DeviceState.ERROR, '');
        this.toast(name === 'SecurityError' ? 'blocked: press again' : 'controller failed');
      }
    }
  }

  disconnectController(slot: number): void {
    const click = this.clicks[slot];
    this.clicks[slot] = undefined;
    click?.disconnect();
    this.input.clear(slot, performance.now());
    this.setController(slot, DeviceState.NONE, '');
  }

  private controllerLost(slot: number): void {
    if (!this.clicks[slot]) return;
    this.clicks[slot] = undefined;
    this.input.clear(slot, performance.now());
    this.setController(slot, DeviceState.NONE, '');
    this.toast('controller lost');
  }

  private setController(slot: number, state: DeviceStateValue, name: string): void {
    this.controllers[slot] = { state, name };
    this.mailbox.send(H2C.DEVICE, [CONTROLLER_KIND + slot, state, ...encodeText(name, 20)]);
    this.options.onDevices?.(this.devices, this.controllers);
  }

  /** Merges controller buttons into PICO-8 player 0 without clobbering touch/gamepad bits. */
  private applyController(now: number): void {
    const buttons = this.options.buttons;
    const bits = this.input.bits();
    if (buttons) {
      buttons[0] = ((buttons[0] ?? 0) & ~this.appliedBits) | bits;
      this.appliedBits = bits;
    }
    for (const event of this.input.takeEvents(now)) this.mailbox.send(H2C.INPUT, [event]);
  }

  toast(text: string): void {
    this.mailbox.send(H2C.TOAST, encodeText(text, 31));
  }

  async connect(kind: SensorKind): Promise<void> {
    if (!this.bluetooth) {
      this.toast('no web bluetooth here');
      return;
    }
    if (this.devices[kind].state === DeviceState.CONNECTING) return;
    this.connections[kind]?.disconnect();
    this.setDevice(kind, DeviceState.CONNECTING, '');
    try {
      const connection = await connectSensor(
        kind,
        this.bluetooth,
        (data) => this.hub.push(kind, data, performance.now()),
        () => this.lost(kind),
      );
      this.connections[kind] = connection;
      if (kind === 'trainer') this.control.reset();
      this.setDevice(kind, DeviceState.CONNECTED, connection.name);
    } catch (error) {
      const name = (error as Error).name;
      if (name === 'NotFoundError') {
        // chooser cancelled
        this.setDevice(kind, DeviceState.NONE, '');
      } else {
        this.options.log?.(`connecting ${kind} failed`, error);
        this.setDevice(kind, DeviceState.ERROR, '');
        this.toast(name === 'SecurityError' ? 'blocked: press again' : `${kind} failed`);
      }
    }
  }

  disconnect(kind: SensorKind): void {
    const connection = this.connections[kind];
    delete this.connections[kind];
    connection?.disconnect();
    this.hub.drop(kind);
    this.setDevice(kind, DeviceState.NONE, '');
  }

  private lost(kind: SensorKind): void {
    if (!this.connections[kind]) return; // disconnected on purpose
    delete this.connections[kind];
    this.hub.drop(kind);
    this.setDevice(kind, DeviceState.NONE, '');
    this.toast(`${kind} lost`);
  }

  private setDevice(kind: SensorKind, state: DeviceStateValue, name: string): void {
    this.devices[kind] = { state, name };
    this.sendDevice(kind);
    this.options.onDevices?.(this.devices, this.controllers);
  }

  private sendDevice(kind: SensorKind): void {
    const { state, name } = this.devices[kind];
    this.mailbox.send(H2C.DEVICE, [SENSOR_KINDS.indexOf(kind), state, ...encodeText(name, 20)]);
  }

  private flags(now: number): number {
    let f = 0;
    if (this.connections.trainer) f |= HostFlag.TRAINER | HostFlag.TRAINER_CONTROL;
    if (this.connections.power) f |= HostFlag.POWER_METER;
    if (this.connections.cadence) f |= HostFlag.CADENCE_SENSOR;
    if (this.hub.current('heartRate', now) !== undefined) f |= HostFlag.HEART_RATE;
    if (this.options.mock) f |= HostFlag.MOCK;
    return f;
  }

  private handle(type: number, payload: number[]): void {
    const kind = SENSOR_KINDS[payload[0] ?? -1];
    switch (type) {
      case C2H.HELLO:
        this.mailbox.send(H2C.HELLO, [PROTOCOL_VERSION]);
        for (const k of SENSOR_KINDS) if (this.devices[k].state !== DeviceState.NONE) this.sendDevice(k);
        this.controllers.forEach((c, slot) => {
          if (c.state !== DeviceState.NONE) this.mailbox.send(H2C.DEVICE, [CONTROLLER_KIND + slot, c.state, ...encodeText(c.name, 20)]);
        });
        break;
      case C2H.CONNECT:
        if (kind) void this.connect(kind);
        else if (payload[0] === CONTROLLER_KIND) void this.connectController();
        break;
      case C2H.DISCONNECT:
        if (kind) this.disconnect(kind);
        else if ((payload[0] ?? 0) >= CONTROLLER_KIND) this.disconnectController((payload[0] ?? 0) - CONTROLLER_KIND);
        break;
      case C2H.SCREENSHOT:
        this.options.onScreenshot?.();
        break;
      default:
        this.options.log?.(`unknown cart message ${type}`);
    }
  }

  private driveTrainer(now: number): void {
    const trainer = this.connections.trainer as TrainerConnection | undefined;
    if (!trainer) return;
    const command = this.control.next(readRideState(this.gpio), now);
    if (!command) return;
    const sent = command.kind === 'power' ? trainer.setTargetPower(command.watts) : trainer.setGrade(command.gradePct);
    sent.catch((error: unknown) => this.options.log?.('trainer command failed', error));
  }
}
