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

export type SensorKind = 'trainer' | 'power' | 'cadence' | 'hr';

/** The subset of `navigator.bluetooth` Zwoft uses (the mock implements it too). */
export interface BluetoothLike {
  requestDevice(options: RequestDeviceOptions): Promise<BluetoothDevice>;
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

const valueOf = (event: Event): DataView => (event.target as BluetoothRemoteGATTCharacteristic).value as DataView;

/** Serialises FTMS control point writes and waits for each response (0x80 opcode result). */
function controlPoint(characteristic: BluetoothRemoteGATTCharacteristic) {
  let queue: Promise<unknown> = Promise.resolve();
  return (bytes: Uint8Array): Promise<void> => {
    const operation = queue.then(async () => {
      let listener: ((event: Event) => void) | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const response = new Promise<void>((resolve, reject) => {
        listener = (event) => {
          const value = valueOf(event);
          if (value.byteLength < 3 || value.getUint8(0) !== 0x80 || value.getUint8(1) !== bytes[0]) return;
          if (value.getUint8(2) === 1) resolve();
          else reject(new Error(`FTMS command ${bytes[0]} rejected (result ${value.getUint8(2)}).`));
        };
        characteristic.addEventListener('characteristicvaluechanged', listener);
        timer = setTimeout(() => reject(new Error(`FTMS command ${bytes[0]} timed out.`)), 5000);
      });
      try {
        const result = response.then(() => null, (error: unknown) => error);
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
        const data = parse(valueOf(event));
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
      const send = controlPoint(cp);
      await send(requestControl());
      await send(startOrResume());
      const trainer: TrainerConnection = {
        ...base,
        kind: 'trainer',
        capabilities,
        setTargetPower: (watts) => send(setTargetPower(watts)),
        setGrade: (gradePct, crr = 0.004, windMps = 0, cw = 0.51) => send(setSimulation({ gradePct, crr, windMps, cw })),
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
