import { describe, it, expect } from 'vitest';
import {
  parseIndoorBikeData, parseHeartRate, parseFitnessMachineFeature, parseSupportedRange,
  parseCyclingPowerMeasurement, setTargetPower, setSimulation,
} from '../src/ble/ftms';

const dv = (bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);

describe('parseIndoorBikeData', () => {
  it('parses speed, cadence and power', () => {
    // flags: cadence (bit2) + power (bit6) = 0x0044; speed present (bit0 = 0)
    const v = dv([0x44, 0x00, 0xc4, 0x09, 0xb4, 0x00, 0xfa, 0x00]);
    expect(parseIndoorBikeData(v)).toEqual({ speedKmh: 25, cadenceRpm: 90, powerW: 250 });
  });

  it('parses heart rate and skips average fields', () => {
    // flags: avg speed(1) + HR(9) => 0x0202
    const v = dv([0x02, 0x02, 0x10, 0x0e, 0x00, 0x0f, 0x8c]);
    expect(parseIndoorBikeData(v)).toEqual({ speedKmh: 36, heartRate: 140 });
  });

  it('handles negative power and missing speed', () => {
    const v = dv([0x41, 0x00, 0x9c, 0xff]);
    expect(parseIndoorBikeData(v)).toEqual({ powerW: -100 });
  });
});

describe('parseHeartRate', () => {
  it('reads 8-bit and 16-bit values', () => {
    expect(parseHeartRate(dv([0x00, 142]))).toEqual({ heartRate: 142 });
    expect(parseHeartRate(dv([0x01, 0x2c, 0x01]))).toEqual({ heartRate: 300 });
  });
});

describe('parseFitnessMachineFeature', () => {
  it('reads supported machine features and target settings', () => {
    expect(parseFitnessMachineFeature(dv([0x02, 0x40, 0, 0, 0x0c, 0x20, 0, 0]))
    ).toEqual({ machineFeatures: 0x4002, targetSettings: 0x200c });
  });
});

describe('parseSupportedRange', () => {
  it('reads signed minimum, maximum, and increment values', () => {
    expect(parseSupportedRange(dv([0, 0, 0x08, 0x07, 1, 0])))
      .toEqual({ min: 0, max: 1800, increment: 1 });
  });
});

describe('parseCyclingPowerMeasurement', () => {
  it('reads signed instantaneous power', () => {
    expect(parseCyclingPowerMeasurement(dv([0, 0, 0x2c, 1]))).toEqual({ powerW: 300 });
    expect(parseCyclingPowerMeasurement(dv([0, 0, 0x9c, 0xff]))).toEqual({ powerW: -100 });
  });
});

describe('control point', () => {
  it('encodes target power little-endian and clamps', () => {
    expect([...setTargetPower(250)]).toEqual([0x05, 250, 0]);
    expect([...setTargetPower(300)]).toEqual([0x05, 0x2c, 0x01]);
    expect([...setTargetPower(-5)]).toEqual([0x05, 0, 0]);
  });

  it('encodes simulation grade', () => {
    const b = setSimulation({ gradePct: -2.5, crr: 0.006, windMps: 2, cw: 0.49 });
    const v = new DataView(b.buffer as ArrayBuffer);
    expect(b[0]).toBe(0x11);
    expect(v.getInt16(1, true)).toBe(2000);
    expect(v.getInt16(3, true)).toBe(-250);
    expect(b[5]).toBe(60);
    expect(b[6]).toBe(49);
    expect(b.length).toBe(7);
  });
});
