// Live GPIO fields: sensor values host -> cart, ride state cart -> host.

import { PIN, type Gpio } from './layout';

const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

export function writeU16(gpio: Gpio, pin: number, value: number): void {
  const v = Math.max(0, Math.min(0xffff, Math.round(value)));
  gpio[pin] = v & 0xff;
  gpio[pin + 1] = v >> 8;
}

export function readU16(gpio: Gpio, pin: number): number {
  return ((gpio[pin] ?? 0) & 0xff) | (((gpio[pin + 1] ?? 0) & 0xff) << 8);
}

export function readS16(gpio: Gpio, pin: number): number {
  const v = readU16(gpio, pin);
  return v >= 0x8000 ? v - 0x10000 : v;
}

export function writeS16(gpio: Gpio, pin: number, value: number): void {
  const v = Math.max(-0x8000, Math.min(0x7fff, Math.round(value)));
  writeU16(gpio, pin, v < 0 ? v + 0x10000 : v);
}

export interface LiveSensors {
  powerW: number;
  cadenceRpm: number;
  heartRate: number;
  speedKmh: number;
}

export function writeSensors(gpio: Gpio, s: LiveSensors): void {
  writeU16(gpio, PIN.POWER, s.powerW);
  gpio[PIN.CADENCE] = clampByte(s.cadenceRpm);
  gpio[PIN.HEART_RATE] = clampByte(s.heartRate);
  writeU16(gpio, PIN.SPEED, s.speedKmh * 10);
}

export interface RideState {
  gradePct: number;
  trainerMode: number;
  targetPowerW: number;
  scene: number;
  /** virtual gear 1..24, 0 = off */
  gear: number;
}

export function readRideState(gpio: Gpio): RideState {
  return {
    gradePct: readS16(gpio, PIN.GRADE) / 100,
    trainerMode: gpio[PIN.TRAINER_MODE] ?? 0,
    targetPowerW: readU16(gpio, PIN.TARGET_POWER),
    scene: gpio[PIN.SCENE] ?? 0,
    gear: gpio[PIN.GEAR] ?? 0,
  };
}
