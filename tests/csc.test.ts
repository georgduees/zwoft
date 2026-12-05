import { describe, expect, it } from 'vitest';
import { createCscCadenceParser } from '../src/ble/csc';

const dv = (bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);

describe('CSC cadence parser', () => {
  it('derives RPM from crank events after skipping optional wheel data', () => {
    const parse = createCscCadenceParser();
    expect(parse(dv([0x03, 0, 0, 0, 0, 0, 0, 4, 0, 0xf8, 0xfd]))).toBeNull();
    expect(parse(dv([0x03, 1, 0, 0, 0, 1, 0, 5, 0, 120, 0])))
      .toEqual({ cadenceRpm: 96 });
  });

  it('handles wrapped revolution and event-time counters', () => {
    const parse = createCscCadenceParser();
    parse(dv([0x02, 0xff, 0xff, 0xf8, 0xfd]));
    expect(parse(dv([0x02, 0, 0, 120, 0]))).toEqual({ cadenceRpm: 96 });
  });

  it('rejects truncated CSC measurements', () => {
    const parse = createCscCadenceParser();
    expect(() => parse(dv([]))).toThrow('CSC Measurement data must contain at least 1 byte.');
    expect(() => parse(dv([0x01, 0, 0]))).toThrow('CSC wheel data is incomplete.');
    expect(() => parse(dv([0x02, 0, 0]))).toThrow('CSC crank data is incomplete.');
  });
});
