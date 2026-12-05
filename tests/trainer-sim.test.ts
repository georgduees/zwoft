import { describe, expect, it } from 'vitest';
import { flywheelKmh, simulatedPowerW } from '../src/physics/trainer-sim';
import { shiftedGrade } from '../src/host/gears';
import { connectSensor, type SensorData, type TrainerConnection } from '../src/ble/devices';
import { createMockBluetooth } from '../src/ble/mock';

const sim = (gradePct: number) => ({ mode: 'sim' as const, gradePct, targetW: 0 });

describe('simulated rider on a trainer', () => {
  it('turns the flywheel like 50x17 on a 2.1 m wheel', () => {
    expect(flywheelKmh(90)).toBeCloseTo(90 / 60 * 50 / 17 * 2.1 * 3.6);
  });

  it('needs more watts in a bigger virtual gear at the same cadence', () => {
    const watts = [8, 12, 16, 20].map((gear) => simulatedPowerW(88, sim(shiftedGrade(0, gear))));
    expect(watts[1]).toBeGreaterThan(120);
    expect(watts[1]).toBeLessThan(220);
    for (let i = 1; i < watts.length; i++) expect(watts[i]).toBeGreaterThan(watts[i - 1]!);
  });

  it('holds the ERG target and stops at zero cadence', () => {
    expect(simulatedPowerW(70, { mode: 'erg', gradePct: 5, targetW: 230 })).toBe(230);
    expect(simulatedPowerW(0, sim(5))).toBe(0);
  });
});

describe('mock trainer', () => {
  const nextPower = (data: SensorData[]) => new Promise<number>((resolve) => {
    const n = data.length;
    const wait = () => (data.length > n + 1 ? resolve(data.at(-1)!.powerW!) : setTimeout(wait, 50));
    wait();
  });

  it('brakes harder on a steeper simulated road and follows ERG', async () => {
    const data: SensorData[] = [];
    const trainer = await connectSensor('trainer', createMockBluetooth(), (d) => data.push(d)) as TrainerConnection;
    await trainer.setGrade(0);
    const flat = await nextPower(data);
    await trainer.setGrade(6);
    const climb = await nextPower(data);
    expect(climb).toBeGreaterThan(flat + 100);
    await trainer.setTargetPower(250);
    expect(await nextPower(data)).toBe(250);
    trainer.disconnect();
  });
});
