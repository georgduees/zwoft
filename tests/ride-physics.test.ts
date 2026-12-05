import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, REFERENCE_CDA, RidePhysics, cdaFor, trainerGrade } from '../src/physics/ride';
import { GPIO_SIZE, C2H, PIN, Scene } from '../src/bridge/layout';
import { readU16, writeU16 } from '../src/bridge/live';
import { Mailbox } from '../src/bridge/mailbox';
import { Host } from '../src/host/host';

/** speed after riding `seconds` at constant power */
function settle(power: number, grade: number, profile = DEFAULT_PROFILE, seconds = 120): number {
  const p = new RidePhysics();
  for (let t = 0; t < seconds * 10; t++) p.step(power, grade, 0.1, profile);
  return p.speedMps * 3.6;
}

describe('ride physics', () => {
  it('scales CdA with body size around the reference rider', () => {
    expect(cdaFor(75, 180)).toBeCloseTo(REFERENCE_CDA);
    expect(cdaFor(95, 195)).toBeGreaterThan(cdaFor(60, 165));
  });

  it('gives realistic road speeds', () => {
    const flat = settle(200, 0);
    expect(flat).toBeGreaterThan(30);
    expect(flat).toBeLessThan(38);
    const climb = settle(250, 7);
    expect(climb).toBeGreaterThan(12);
    expect(climb).toBeLessThan(18);
    expect(settle(0, -6)).toBeGreaterThan(40); // rolling downhill
  });

  it('favours light riders uphill and heavy riders downhill', () => {
    const light = { ...DEFAULT_PROFILE, riderKg: 60, heightCm: 170 };
    const heavy = { ...DEFAULT_PROFILE, riderKg: 90, heightCm: 185 };
    expect(settle(250, 8, light)).toBeGreaterThan(settle(250, 8, heavy));
    expect(settle(100, -5, heavy)).toBeGreaterThan(settle(100, -5, light));
  });

  it('accelerates gradually instead of jumping to the end speed', () => {
    const p = new RidePhysics();
    p.step(300, 0, 1, DEFAULT_PROFILE);
    expect(p.speedMps * 3.6).toBeLessThan(15);
  });

  it('scales the trainer grade by difficulty and softens descents', () => {
    expect(trainerGrade(10, 50)).toBe(5);
    expect(trainerGrade(10, 100)).toBe(10);
    expect(trainerGrade(-10, 100)).toBe(-5);
    expect(trainerGrade(-10, 50)).toBe(-2.5);
    expect(trainerGrade(8, 0)).toBe(0);
  });
});

describe('Host ride speed', () => {
  it('writes the physics speed while riding and takes the cart profile', () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let now = 0;
    const host = new Host(gpio, undefined, { now: () => now });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    cart.send(C2H.PROFILE, [62, 68, 7, 80, 52, 0, 1, ...[...'harbor flats'].map((c) => c.charCodeAt(0))]);
    gpio[PIN.SCENE] = Scene.RIDING;
    writeU16(gpio, PIN.RIDER_POWER, 220);
    for (let i = 0; i < 60 * 30; i++) {
      cart.poll();
      now += 1000 / 60;
      host.tick(now);
    }
    expect(host.recorder).toBeNull(); // no store in this test
    expect(host.profile).toEqual({ riderKg: 62, heightCm: 168, bikeKg: 7, difficultyPct: 80, ftpW: 260 });
    const kmh = readU16(gpio, PIN.RIDE_SPEED) / 100;
    expect(kmh).toBeGreaterThan(28);
    gpio[PIN.SCENE] = Scene.PAUSED;
    host.tick(now + 16);
    expect(readU16(gpio, PIN.RIDE_SPEED)).toBe(0);
  });
});
