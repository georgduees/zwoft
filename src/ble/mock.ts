// Fake Web Bluetooth for demos and tests (enable with ?mock=1).
// Emits plausible, slowly varying trainer, power, cadence and HR data and
// acknowledges every FTMS control point write.

import {
  FTMS_SERVICE, INDOOR_BIKE_DATA, FITNESS_MACHINE_FEATURE, SUPPORTED_RESISTANCE_LEVEL_RANGE,
  SUPPORTED_POWER_RANGE, FTMS_CONTROL_POINT, HR_MEASUREMENT,
  CYCLING_POWER_SERVICE, CYCLING_POWER_MEASUREMENT,
} from './ftms';
import { CSC_SERVICE, CSC_MEASUREMENT } from './csc';
import type { BluetoothLike } from './devices';

export interface MockLog {
  writes: number[][];
  requests: number[];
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

export function createMockBluetooth(log: MockLog = { writes: [], requests: [] }): BluetoothLike & { log: MockLog } {
  const t0 = Date.now();
  const watts = () => Math.round(200 + 60 * Math.sin((Date.now() - t0) / 9000));
  const cadence = () => Math.round(88 + 6 * Math.sin((Date.now() - t0) / 5000));

  const make = (name: string, id: string, chars: Record<number, Emitter>, tick: () => void) => {
    const device = new EventTarget() as BluetoothDevice;
    let timer: ReturnType<typeof setInterval> | undefined;
    const gatt = {
      connected: false,
      connect: async () => {
        gatt.connected = true;
        timer = setInterval(tick, 250);
        return { getPrimaryService: async () => ({ getCharacteristic: async (uuid: number) => chars[uuid] }) };
      },
      disconnect: () => {
        clearInterval(timer);
        gatt.connected = false;
        device.dispatchEvent(new Event('gattserverdisconnected'));
      },
    };
    Object.assign(device, { name, id, gatt });
    return device;
  };

  const trainer: Record<number, Emitter> = {
    [FITNESS_MACHINE_FEATURE]: characteristic(undefined, [0x02, 0x40, 0, 0, 0x0c, 0x20, 0, 0]),
    [SUPPORTED_POWER_RANGE]: characteristic(undefined, [0, 0, 0x08, 0x07, 1, 0]),
    [SUPPORTED_RESISTANCE_LEVEL_RANGE]: characteristic(undefined, [0, 0, 100, 0, 1, 0]),
    [INDOOR_BIKE_DATA]: characteristic(),
    [FTMS_CONTROL_POINT]: characteristic((bytes, self) => {
      log.writes.push(bytes);
      self.emit([0x80, bytes[0] ?? 0, 1]);
    }),
  };
  // flags 0x0044: speed + cadence + power
  const trainerDevice = make('Mock Trainer', 'mock-trainer', trainer, () => {
    trainer[INDOOR_BIKE_DATA]?.emit([0x44, 0, ...u16(3200), ...u16(cadence() * 2), ...u16(watts())]);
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
    eventTime = (eventTime + Math.round(60 * 1024 / cadence())) & 0xffff;
    csc[CSC_MEASUREMENT]?.emit([0x02, ...u16(revolutions), ...u16(eventTime)]);
  });

  const hr: Record<number, Emitter> = { [HR_MEASUREMENT]: characteristic() };
  const hrDevice = make('Mock HRM', 'mock-hr', hr, () => {
    hr[HR_MEASUREMENT]?.emit([0, Math.round(120 + watts() / 8)]);
  });

  return {
    log,
    requestDevice: async (options) => {
      const filters = 'filters' in options ? options.filters ?? [] : [];
      const service = filters[0]?.services?.[0] as number | undefined;
      log.requests.push(service ?? 0);
      if (service === FTMS_SERVICE) return trainerDevice;
      if (service === CYCLING_POWER_SERVICE) return powerDevice;
      if (service === CSC_SERVICE) return cadenceDevice;
      return hrDevice;
    },
  };
}
