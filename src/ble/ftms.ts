// Bluetooth GATT services/characteristics and parsers for FTMS trainers,
// Cycling Power meters and Heart Rate sensors. Ported from pZwift.

export const FTMS_SERVICE = 0x1826;
export const INDOOR_BIKE_DATA = 0x2ad2;
export const FITNESS_MACHINE_FEATURE = 0x2acc;
export const SUPPORTED_RESISTANCE_LEVEL_RANGE = 0x2ad6;
export const SUPPORTED_POWER_RANGE = 0x2ad8;
export const FTMS_CONTROL_POINT = 0x2ad9;
export const HR_SERVICE = 0x180d;
export const HR_MEASUREMENT = 0x2a37;
export const CYCLING_POWER_SERVICE = 0x1818;
export const CYCLING_POWER_MEASUREMENT = 0x2a63;

export interface MachineFeature {
  machineFeatures: number;
  targetSettings: number;
}

export interface SupportedRange {
  min: number;
  max: number;
  increment: number;
}

export interface IndoorBikeData {
  speedKmh?: number;
  cadenceRpm?: number;
  distanceM?: number;
  resistance?: number;
  powerW?: number;
  heartRate?: number;
}

export function parseFitnessMachineFeature(view: DataView): MachineFeature {
  if (view.byteLength < 8) throw new RangeError('FTMS feature data must contain 8 bytes.');
  return {
    machineFeatures: view.getUint32(0, true),
    targetSettings: view.getUint32(4, true),
  };
}

export function parseSupportedRange(view: DataView): SupportedRange {
  if (view.byteLength < 6) throw new RangeError('FTMS range data must contain 6 bytes.');
  return {
    min: view.getInt16(0, true),
    max: view.getInt16(2, true),
    increment: view.getInt16(4, true),
  };
}

export function parseCyclingPowerMeasurement(view: DataView): { powerW: number } {
  if (view.byteLength < 4) throw new RangeError('Cycling Power Measurement data must contain 4 bytes.');
  return { powerW: view.getInt16(2, true) };
}

export function parseIndoorBikeData(view: DataView): IndoorBikeData {
  const flags = view.getUint16(0, true);
  let o = 2;
  const out: IndoorBikeData = {};
  const u16 = () => { const v = view.getUint16(o, true); o += 2; return v; };
  const s16 = () => { const v = view.getInt16(o, true); o += 2; return v; };

  // bit 0 = "more data": instantaneous speed is present when it is NOT set
  if (!(flags & 0x0001)) out.speedKmh = u16() / 100;
  if (flags & 0x0002) o += 2; // average speed
  if (flags & 0x0004) out.cadenceRpm = u16() / 2;
  if (flags & 0x0008) o += 2; // average cadence
  if (flags & 0x0010) { out.distanceM = view.getUint16(o, true) | (view.getUint8(o + 2) << 16); o += 3; }
  if (flags & 0x0020) out.resistance = s16();
  if (flags & 0x0040) out.powerW = s16();
  if (flags & 0x0080) o += 2; // average power
  if (flags & 0x0100) o += 5; // expended energy
  if (flags & 0x0200) { out.heartRate = view.getUint8(o); o += 1; }
  return out;
}

export function parseHeartRate(view: DataView): { heartRate: number } {
  const flags = view.getUint8(0);
  return { heartRate: flags & 0x01 ? view.getUint16(1, true) : view.getUint8(1) };
}

// FTMS Control Point commands
export const requestControl = (): Uint8Array => new Uint8Array([0x00]);
export const startOrResume = (): Uint8Array => new Uint8Array([0x07]);

export function setTargetPower(watts: number): Uint8Array {
  const w = Math.max(0, Math.min(4000, Math.round(watts)));
  return new Uint8Array([0x05, w & 0xff, w >> 8]);
}

export interface SimulationParams {
  gradePct: number;
  windMps?: number;
  crr?: number;
  cw?: number;
}

/** Indoor bike simulation: grade 0.01 %, wind 0.001 m/s, crr 0.0001, cw 0.01 kg/m. */
export function setSimulation({ gradePct, windMps = 0, crr = 0.004, cw = 0.51 }: SimulationParams): Uint8Array {
  const buf = new DataView(new ArrayBuffer(6));
  buf.setInt16(0, Math.round(windMps * 1000), true);
  buf.setInt16(2, Math.round(gradePct * 100), true);
  buf.setUint8(4, Math.round(crr * 10000));
  buf.setUint8(5, Math.round(cw * 100));
  return new Uint8Array([0x11, ...new Uint8Array(buf.buffer)]);
}
