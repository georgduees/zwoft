import { describe, expect, it } from 'vitest';
import { Decoder, Stream } from '@garmin/fitsdk';
import { Scene } from '../src/bridge/layout';
import { DEFAULT_PROFILE } from '../src/physics/ride';
import { Recorder, type RecorderInput } from '../src/record/recorder';
import { MemoryRideStore } from '../src/record/store';
import { fitCrc, fitFileName, toFit } from '../src/record/fit';

const T0 = Date.UTC(2026, 11, 5, 18, 0, 0);
const riding: RecorderInput = { scene: Scene.RIDING, gradePct: 1, gear: 12, powerW: 210, cadenceRpm: 88, heartRate: 142, speedKmh: 36 };

function recordRide() {
  let now = T0;
  const rec = new Recorder(new MemoryRideStore(), () => now);
  const run = (input: RecorderInput, seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) { now += 1000 / 60; rec.tick(input, DEFAULT_PROFILE); }
  };
  run(riding, 20);
  run({ ...riding, scene: Scene.PAUSED }, 10);
  run({ ...riding, powerW: 300 }, 20);
  run({ ...riding, scene: Scene.SUMMARY }, 1);
  return rec.last!;
}

describe('FIT export', () => {
  it('produces a file Garmin\'s decoder reads without errors', () => {
    const ride = recordRide();
    const bytes = toFit(ride);
    const stream = Stream.fromByteArray(Array.from(bytes));
    expect(Decoder.isFIT(stream)).toBe(true);
    const decoder = new Decoder(stream);
    expect(decoder.checkIntegrity()).toBe(true);
    const { messages: decoded, errors } = decoder.read();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const messages = decoded as Record<string, any[]>;
    expect(errors).toEqual([]);

    expect(messages.fileIdMesgs?.[0]?.type).toBe('activity');
    const records = messages.recordMesgs ?? [];
    expect(records.length).toBe(ride.samples.length);
    expect(records[0]?.power).toBe(210);
    expect(records.at(-1)?.power).toBe(300);
    expect(records[0]?.heartRate).toBe(142);
    expect(records[0]?.cadence).toBe(88);
    expect(records[0]?.enhancedSpeed ?? records[0]?.speed).toBeCloseTo(10, 2);
    expect(records[0]?.timestamp.getTime() / 1000).toBe(Math.round(ride.samples[0]!.t / 1000));

    const session = messages.sessionMesgs?.[0];
    expect(session?.sport).toBe('cycling');
    expect(session?.subSport).toBe('virtualActivity');
    expect(session?.totalTimerTime).toBeCloseTo(ride.samples.length, 0);
    expect(session?.totalElapsedTime).toBeGreaterThan(session?.totalTimerTime ?? 0); // includes the pause
    expect(session?.totalDistance).toBeCloseTo(ride.samples.at(-1)!.distanceM, 0);
    expect(session?.maxPower).toBe(300);
    expect(messages.lapMesgs).toHaveLength(1);
    expect(messages.activityMesgs?.[0]?.numSessions).toBe(1);
    // timer stopped for the pause and started again
    const timer = (messages.eventMesgs ?? []).map((e: { eventType: string }) => e.eventType);
    expect(timer).toEqual(['start', 'stopAll', 'start', 'stopAll']);
    expect(fitFileName(ride)).toBe('zwoft-2026-12-05-18-00.fit');
  });

  it('computes the FIT CRC', () => {
    expect(fitCrc(new Uint8Array([]))).toBe(0);
    const file = toFit(recordRide());
    expect(fitCrc(file)).toBe(0); // CRC over data + appended CRC is zero
  });
});
