// Fake Web Bluetooth for demos and tests (enable with ?mock=1).
// Emits plausible, slowly varying trainer, power, cadence and HR data and
// acknowledges every FTMS control point write.

import { flywheelKmh, simulatedCadence, simulatedPowerW } from '../physics/trainer-sim';
import {
  FTMS_SERVICE, INDOOR_BIKE_DATA, FITNESS_MACHINE_FEATURE, SUPPORTED_RESISTANCE_LEVEL_RANGE,
  SUPPORTED_POWER_RANGE, FTMS_CONTROL_POINT, HR_MEASUREMENT,
  CYCLING_POWER_SERVICE, CYCLING_POWER_MEASUREMENT,
} from './ftms';
import { CSC_SERVICE, CSC_MEASUREMENT } from './csc';
import type { BluetoothLike } from './devices';
import {
  CLICK_ASYNC, CLICK_BITMAP, CLICK_SYNC_RX, CLICK_SYNC_TX, CLICK_V2_SERVICE, type ClickButton,
} from './zwift-click';

export interface MockLog {
  writes: number[][];
  requests: (number | string)[];
}

/** Simulates radio problems: drop a link, make a device unreachable. */
export interface MockRadio {
  /** the link of a device drops as if out of range */
  drop(id: string): void;
  /** while false, connecting to the device fails */
  setAvailable(id: string, available: boolean): void;
  /** the simulated rider stops pedalling, or goes on */
  pedal(on: boolean): void;
}

export interface MockClick {
  press(pod: number, button: ClickButton): void;
  release(pod: number, button: ClickButton): void;
}

type Emitter = EventTarget & {
  emit(bytes: number[]): void;
  startNotifications(): Promise<Emitter>;
  readValue(): Promise<DataView>;
  writeValueWithResponse(bytes: BufferSource): Promise<void>;
};

function characteristic(onWrite?: (bytes: number[], self: Emitter) => void, value?: number[]): Emitter {
  const target = new EventTarget() as Emitter;
  target.startNotifications = async () => target;
  target.readValue = async () => new DataView(new Uint8Array(value ?? []).buffer);
  target.writeValueWithResponse = async (bytes) => {
    onWrite?.([...new Uint8Array(bytes as ArrayBuffer)], target);
  };
  target.emit = (bytes) => {
    const event = new Event('characteristicvaluechanged');
    Object.defineProperty(event, 'target', { value: { value: new DataView(new Uint8Array(bytes).buffer) } });
    target.dispatchEvent(event);
  };
  return target;
}

const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];

export function createMockBluetooth(
  log: MockLog = { writes: [], requests: [] },
): BluetoothLike & { log: MockLog; click: MockClick; radio: MockRadio } {
  const unavailable = new Set<string>();
  const all = new Map<string, BluetoothDevice>();
  const t0 = Date.now();
  // the simulated rider pedals ~88 rpm; the trainer brakes like the road it
  // was told to simulate (SIM) or holds the target (ERG): see physics/trainer-sim.ts
  const control = { mode: 'sim' as 'sim' | 'erg', gradePct: 0, targetW: 200 };
  let pedalling = true;
  const cadence = () => (pedalling ? Math.round(simulatedCadence(Date.now() - t0)) : 0);
  const watts = () => (pedalling ? simulatedPowerW(cadence(), control) : 0);

  const make = (name: string, id: string, chars: Record<number | string, Emitter>, tick: () => void) => {
    const device = new EventTarget() as BluetoothDevice;
    let timer: ReturnType<typeof setInterval> | undefined;
    const gatt = {
      connected: false,
      connect: async () => {
        if (unavailable.has(id)) throw new DOMException('Connection failed.', 'NetworkError');
        gatt.connected = true;
        timer = setInterval(tick, 250);
        return { getPrimaryService: async () => ({ getCharacteristic: async (uuid: number | string) => chars[uuid] }) };
      },
      disconnect: () => {
        clearInterval(timer);
        gatt.connected = false;
        device.dispatchEvent(new Event('gattserverdisconnected'));
      },
    };
    Object.assign(device, { name, id, gatt });
    all.set(id, device);
    return device;
  };

  const trainer: Record<number, Emitter> = {
    [FITNESS_MACHINE_FEATURE]: characteristic(undefined, [0x02, 0x40, 0, 0, 0x0c, 0x20, 0, 0]),
    [SUPPORTED_POWER_RANGE]: characteristic(undefined, [0, 0, 0x08, 0x07, 1, 0]),
    [SUPPORTED_RESISTANCE_LEVEL_RANGE]: characteristic(undefined, [0, 0, 100, 0, 1, 0]),
    [INDOOR_BIKE_DATA]: characteristic(),
    [FTMS_CONTROL_POINT]: characteristic((bytes, self) => {
      log.writes.push(bytes);
      const v = new DataView(Uint8Array.from(bytes).buffer);
      if (bytes[0] === 0x11 && bytes.length >= 5) Object.assign(control, { mode: 'sim', gradePct: v.getInt16(3, true) / 100 });
      if (bytes[0] === 0x05 && bytes.length >= 3) Object.assign(control, { mode: 'erg', targetW: v.getInt16(1, true) });
      self.emit([0x80, bytes[0] ?? 0, 1]);
    }),
  };
  // flags 0x0044: speed + cadence + power
  const trainerDevice = make('Mock Trainer', 'mock-trainer', trainer, () => {
    trainer[INDOOR_BIKE_DATA]?.emit([0x44, 0, ...u16(Math.round(flywheelKmh(cadence()) * 100)), ...u16(cadence() * 2), ...u16(watts())]);
  });

  const power: Record<number, Emitter> = { [CYCLING_POWER_MEASUREMENT]: characteristic() };
  const powerDevice = make('Mock Power Meter', 'mock-power', power, () => {
    power[CYCLING_POWER_MEASUREMENT]?.emit([0, 0, ...u16(watts())]);
  });

  const csc: Record<number, Emitter> = { [CSC_MEASUREMENT]: characteristic() };
  let revolutions = 0;
  let eventTime = 0;
  const cadenceDevice = make('Mock Cadence', 'mock-cadence', csc, () => {
    revolutions = (revolutions + 1) & 0xffff;
    eventTime = (eventTime + Math.round(60 * 1024 / Math.max(cadence(), 1))) & 0xffff;
    csc[CSC_MEASUREMENT]?.emit([0x02, ...u16(revolutions), ...u16(eventTime)]);
  });

  const hr: Record<number, Emitter> = { [HR_MEASUREMENT]: characteristic() };
  const hrDevice = make('Mock HRM', 'mock-hr', hr, () => {
    hr[HR_MEASUREMENT]?.emit([0, Math.round(120 + watts() / 8)]);
  });

  // Zwift Click v2 pods: left (D-pad, minus) and right (buttons, plus)
  const pods = [0, 1].map((pod) => {
    const chars: Record<string, Emitter> = {
      [CLICK_ASYNC]: characteristic(),
      [CLICK_SYNC_RX]: characteristic((bytes) => log.writes.push(bytes)),
      [CLICK_SYNC_TX]: characteristic(),
    };
    const pressed = new Set<ClickButton>();
    const emit = () => {
      let bitmap = 0x11ff;
      for (const b of pressed) bitmap &= ~CLICK_BITMAP[b];
      chars[CLICK_ASYNC]?.emit([0x23, 0x08, (bitmap & 0x7f) | 0x80, bitmap >> 7]);
    };
    const device = make(`Zwift Click ${pod ? 'R' : 'L'}`, `mock-click-${pod}`, chars, () => {});
    return { device, pressed, emit };
  });
  let nextPod = 0;
  const click: MockClick = {
    press: (pod, button) => { pods[pod]?.pressed.add(button); pods[pod]?.emit(); },
    release: (pod, button) => { pods[pod]?.pressed.delete(button); pods[pod]?.emit(); },
  };

  const radio: MockRadio = {
    drop: (id) => all.get(id)?.gatt?.disconnect(),
    setAvailable: (id, available) => { if (available) unavailable.delete(id); else unavailable.add(id); },
    pedal: (on) => { pedalling = on; },
  };

  const granted = new Set<BluetoothDevice>();
  return {
    log,
    click,
    radio,
    getDevices: async () => [...granted],
    requestDevice: async (options) => {
      const filters = 'filters' in options ? options.filters ?? [] : [];
      const service = filters[0]?.services?.[0] as number | string | undefined;
      log.requests.push(service ?? 0);
      const device = service === CLICK_V2_SERVICE ? (pods[nextPod++ % 2] as (typeof pods)[number]).device
        : service === FTMS_SERVICE ? trainerDevice
        : service === CYCLING_POWER_SERVICE ? powerDevice
        : service === CSC_SERVICE ? cadenceDevice
        : hrDevice;
      granted.add(device);
      return device;
    },
  };
}
