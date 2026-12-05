import { describe, expect, it } from 'vitest';
import { connectSensor, type SensorData, type TrainerConnection } from '../src/ble/devices';
import { createMockBluetooth } from '../src/ble/mock';
import { FTMS_SERVICE, HR_SERVICE } from '../src/ble/ftms';

const firstData = (kind: Parameters<typeof connectSensor>[0]) => new Promise<SensorData>((resolve, reject) => {
  const bluetooth = createMockBluetooth();
  connectSensor(kind, bluetooth, (d) => { resolve(d); }).then((c) => setTimeout(() => c.disconnect(), 600), reject);
});

describe('connectSensor with the mock', () => {
  it('connects a trainer, takes control and sends grade commands', async () => {
    const bluetooth = createMockBluetooth();
    const trainer = await connectSensor('trainer', bluetooth, () => {}) as TrainerConnection;
    expect(trainer.name).toBe('Mock Trainer');
    expect(bluetooth.log.requests).toEqual([FTMS_SERVICE]);
    await trainer.setGrade(3.5);
    expect(bluetooth.log.writes).toEqual([[0x00], [0x07], [0x11, 0, 0, 0x5e, 0x01, 40, 51]]);
    trainer.disconnect();
  });

  it('reports a disconnect once', async () => {
    let drops = 0;
    const hr = await connectSensor('hr', createMockBluetooth(), () => {}, () => { drops++; });
    hr.disconnect();
    expect(drops).toBe(1);
  });

  it('streams parsed data for every sensor kind', async () => {
    expect((await firstData('trainer')).powerW).toBeGreaterThan(0);
    expect((await firstData('power')).powerW).toBeGreaterThan(0);
    expect((await firstData('cadence')).cadenceRpm).toBeGreaterThan(0);
    expect((await firstData('hr')).heartRate).toBeGreaterThan(0);
  });

  it('requests the heart-rate service for HR straps', async () => {
    const bluetooth = createMockBluetooth();
    (await connectSensor('hr', bluetooth, () => {})).disconnect();
    expect(bluetooth.log.requests).toEqual([HR_SERVICE]);
  });
});
