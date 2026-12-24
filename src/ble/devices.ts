// Connect Web Bluetooth devices: FTMS trainer, power meter, cadence sensor
// and heart-rate strap. Ported from pZwift; the four device kinds share one
// connection routine.

import {
  FTMS_SERVICE, INDOOR_BIKE_DATA, FITNESS_MACHINE_FEATURE, SUPPORTED_RESISTANCE_LEVEL_RANGE,
  SUPPORTED_POWER_RANGE, FTMS_CONTROL_POINT, HR_SERVICE, HR_MEASUREMENT,
  CYCLING_POWER_SERVICE, CYCLING_POWER_MEASUREMENT,
  parseIndoorBikeData, parseHeartRate, parseFitnessMachineFeature, parseSupportedRange,
  parseCyclingPowerMeasurement, requestControl, startOrResume, setSimulation, setTargetPower,
  type IndoorBikeData, type MachineFeature, type SupportedRange,
} from './ftms';
import { CSC_SERVICE, CSC_MEASUREMENT, createCscCadenceParser } from './csc';
import { bytesOf, describeControlPoint, emitTrace, trace } from './trace';

export type SensorKind = 'trainer' | 'power' | 'cadence' | 'hr';

/** The subset of `navigator.bluetooth` Zwoft uses (the mock implements it too). */
export interface BluetoothLike {
  requestDevice(options: RequestDeviceOptions): Promise<BluetoothDevice>;
  /** devices this site may use without the chooser (Chrome) */
  getDevices?(): Promise<BluetoothDevice[]>;
}

/**
 * Waits until a known device advertises (it is in range and awake), at most
 * `ms`. Without watchAdvertisements it returns at once and connect decides.
 */
export async function inRange(device: BluetoothDevice, ms = 10000): Promise<boolean> {
  const watch = (device as { watchAdvertisements?: (o?: { signal?: AbortSignal }) => Promise<void> }).watchAdvertisements;
  if (!watch) return true;
  const abort = new AbortController();
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      device.addEventListener('advertisementreceived', () => { clearTimeout(timer); resolve(true); }, { once: true });
      watch.call(device, { signal: abort.signal }).catch(() => { clearTimeout(timer); resolve(true); });
    });
  } finally {
    abort.abort();
  }
}

export interface SensorData {
  powerW?: number;
  cadenceRpm?: number;
  heartRate?: number;
  speedKmh?: number;
}

export interface Connection {
  kind: SensorKind;
  name: string;
  deviceId: string;
  disconnect(): void;
}

export interface TrainerConnection extends Connection {
  kind: 'trainer';
  capabilities: MachineFeature & { powerRange: SupportedRange | null; resistanceRange: SupportedRange | null };
  setTargetPower(watts: number): Promise<void>;
  setGrade(gradePct: number, crr?: number, windMps?: number, cw?: number): Promise<void>;
}

export const SERVICE_OF: Record<SensorKind, number> = {
  trainer: FTMS_SERVICE,
  power: CYCLING_POWER_SERVICE,
  cadence: CSC_SERVICE,
  hr: HR_SERVICE,
};

const CHANNEL_NAMES: Record<number, string> = {
  [INDOOR_BIKE_DATA]: 'indoor bike data',
  [CYCLING_POWER_MEASUREMENT]: 'power measurement',
  [CSC_MEASUREMENT]: 'csc measurement',
  [HR_MEASUREMENT]: 'heart rate',
};

const valueOf = (event: Event): DataView => (event.target as BluetoothRemoteGATTCharacteristic).value as DataView;

/** FTMS result: another app took the control of the trainer */
const NOT_PERMITTED = 5;

class FtmsRejected extends Error {
  constructor(command: number, readonly result: number) {
    super(`FTMS command ${command} rejected (result ${result}).`);
  }
}

/** Serialises FTMS control point writes and waits for each response (0x80 opcode result). */
function controlPoint(characteristic: BluetoothRemoteGATTCharacteristic, source: string) {
  let queue: Promise<unknown> = Promise.resolve();
  return (bytes: Uint8Array): Promise<void> => {
    const operation = queue.then(async () => {
      let listener: ((event: Event) => void) | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const response = new Promise<void>((resolve, reject) => {
        listener = (event) => {
          const value = valueOf(event);
          if (trace.listener) {
            const b = bytesOf(value);
            emitTrace({ source, channel: 'control point', direction: 'rx', bytes: b, note: describeControlPoint(b) });
          }
          if (value.byteLength < 3 || value.getUint8(0) !== 0x80 || value.getUint8(1) !== bytes[0]) return;
          if (value.getUint8(2) === 1) resolve();
          else reject(new FtmsRejected(bytes[0] ?? 0, value.getUint8(2)));
        };
        characteristic.addEventListener('characteristicvaluechanged', listener);
        timer = setTimeout(() => reject(new Error(`FTMS command ${bytes[0]} timed out.`)), 5000);
      });
      try {
        const result = response.then(() => null, (error: unknown) => error);
        if (trace.listener) emitTrace({ source, channel: 'control point', direction: 'tx', bytes, note: describeControlPoint(bytes) });
        await characteristic.writeValueWithResponse(bytes as BufferSource);
        const error = await result;
        if (error) throw error;
      } finally {
        clearTimeout(timer);
        if (listener) characteristic.removeEventListener('characteristicvaluechanged', listener);
      }
    });
    queue = operation.catch(() => {});
    return operation;
  };
}

async function readSupportedRange(service: BluetoothRemoteGATTService, uuid: number, supported: boolean) {
  if (!supported) return null;
  try {
    const characteristic = await service.getCharacteristic(uuid);
    return parseSupportedRange(await characteristic.readValue());
  } catch (error) {
    if ((error as Error).name === 'NotFoundError') return null;
    throw error;
  }
}

/** Opens the browser device chooser for a sensor kind (needs a user gesture). */
export function pickDevice(kind: SensorKind, bluetooth: BluetoothLike): Promise<BluetoothDevice> {
  return bluetooth.requestDevice({ filters: [{ services: [SERVICE_OF[kind]] }] });
}

/**
 * Connects to an already chosen device. Works again after the link dropped,
 * without a user gesture. `onData` receives parsed values, `onDisconnect`
 * fires once when this connection ends (listeners are removed then).
 */
export async function openSensor(
  kind: SensorKind,
  device: BluetoothDevice,
  onData: (data: SensorData) => void,
  onDisconnect: () => void = () => {},
): Promise<Connection | TrainerConnection> {
  const serviceId = SERVICE_OF[kind];
  const cleanups: (() => void)[] = [];
  const disconnected = () => {
    device.removeEventListener('gattserverdisconnected', disconnected);
    for (const cleanup of cleanups.splice(0)) cleanup();
    onDisconnect();
  };
  device.addEventListener('gattserverdisconnected', disconnected);
  const gatt = device.gatt;
  if (!gatt) throw new Error('Device has no GATT server.');
  const base = { kind, name: device.name ?? kind, deviceId: device.id, disconnect: () => gatt.disconnect() };
  try {
    const server = await gatt.connect();
    const service = await server.getPrimaryService(serviceId);
    const listen = async (uuid: number, parse: (view: DataView) => SensorData | null) => {
      const characteristic = await service.getCharacteristic(uuid);
      const listener = (event: Event) => {
        const view = valueOf(event);
        const data = parse(view);
        if (trace.listener) {
          emitTrace({ source: base.name, channel: CHANNEL_NAMES[uuid] ?? `0x${uuid.toString(16)}`, direction: 'rx', bytes: bytesOf(view), note: data ? JSON.stringify(data) : undefined });
        }
        if (data) onData(data);
      };
      characteristic.addEventListener('characteristicvaluechanged', listener);
      cleanups.push(() => characteristic.removeEventListener('characteristicvaluechanged', listener));
      await characteristic.startNotifications();
    };

    if (kind === 'trainer') {
      const feature = parseFitnessMachineFeature(
        await (await service.getCharacteristic(FITNESS_MACHINE_FEATURE)).readValue(),
      );
      const capabilities = {
        ...feature,
        powerRange: await readSupportedRange(service, SUPPORTED_POWER_RANGE, Boolean(feature.targetSettings & (1 << 3))),
        resistanceRange: await readSupportedRange(service, SUPPORTED_RESISTANCE_LEVEL_RANGE, Boolean(feature.targetSettings & (1 << 2))),
      };
      await listen(INDOOR_BIKE_DATA, (view) => pickBikeData(parseIndoorBikeData(view)));
      const cp = await service.getCharacteristic(FTMS_CONTROL_POINT);
      await cp.startNotifications();
      const send = controlPoint(cp, base.name);
      await send(requestControl());
      await send(startOrResume());
      // control lost to another app (or a trainer restart): take it back once and repeat
      const command = async (bytes: Uint8Array) => {
        try {
          await send(bytes);
        } catch (error) {
          if (!(error instanceof FtmsRejected) || error.result !== NOT_PERMITTED) throw error;
          await send(requestControl());
          await send(startOrResume());
          await send(bytes);
        }
      };
      const trainer: TrainerConnection = {
        ...base,
        kind: 'trainer',
        capabilities,
        setTargetPower: (watts) => command(setTargetPower(watts)),
        setGrade: (gradePct, crr = 0.004, windMps = 0, cw = 0.51) => command(setSimulation({ gradePct, crr, windMps, cw })),
      };
      return trainer;
    }
    if (kind === 'power') await listen(CYCLING_POWER_MEASUREMENT, parseCyclingPowerMeasurement);
    else if (kind === 'cadence') await listen(CSC_MEASUREMENT, createCscCadenceParser());
    else await listen(HR_MEASUREMENT, parseHeartRate);
    return base;
  } catch (error) {
    device.removeEventListener('gattserverdisconnected', disconnected);
    for (const cleanup of cleanups.splice(0)) cleanup();
    if (gatt.connected) gatt.disconnect();
    throw error;
  }
}

/** Chooser + connect in one step. */
export async function connectSensor(
  kind: SensorKind,
  bluetooth: BluetoothLike,
  onData: (data: SensorData) => void,
  onDisconnect: () => void = () => {},
): Promise<Connection | TrainerConnection> {
  return openSensor(kind, await pickDevice(kind, bluetooth), onData, onDisconnect);
}

function pickBikeData(d: IndoorBikeData): SensorData {
  const out: SensorData = {};
  if (d.powerW !== undefined) out.powerW = d.powerW;
  if (d.cadenceRpm !== undefined) out.cadenceRpm = d.cadenceRpm;
  if (d.heartRate !== undefined) out.heartRate = d.heartRate;
  if (d.speedKmh !== undefined) out.speedKmh = d.speedKmh;
  return out;
}
