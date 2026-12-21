import { describe, expect, it } from 'vitest';
import { Decoder, Stream } from '@garmin/fitsdk';
import { Scene } from '../src/bridge/layout';
import { DEFAULT_PROFILE } from '../src/physics/ride';
import { Recorder, type RecorderInput } from '../src/record/recorder';
import { MemoryRideStore } from '../src/record/store';
import { fitCrc, fitFileName, toFit } from '../src/record/fit';
import { toTcx } from '../src/record/tcx';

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
    // the totals Strava shows on rides without GPS (1 % for 40 s at 36 km/h: about 4 m)
    expect(session?.maxHeartRate).toBe(142);
    expect(session?.avgCadence).toBe(88);
    expect(session?.maxCadence).toBe(88);
    expect(session?.totalAscent).toBeGreaterThanOrEqual(3);
    expect(session?.totalAscent).toBeLessThanOrEqual(5);
    expect(messages.lapMesgs?.[0]?.totalAscent).toBe(session?.totalAscent);
    expect(messages.lapMesgs).toHaveLength(1);
    expect(messages.activityMesgs?.[0]?.numSessions).toBe(1);
    // timer stopped for the pause and started again
    const timer = (messages.eventMesgs ?? []).map((e: { eventType: string }) => e.eventType);
    expect(timer).toEqual(['start', 'stopAll', 'start', 'stopAll']);
    expect(fitFileName(ride)).toBe('zwoft-2026-12-05-18-00.fit');
  });

  it('writes a lap per ride lap (CRIT: warm-up, race laps, after the finish)', () => {
    let now = T0;
    const rec = new Recorder(new MemoryRideStore(), () => now);
    const run = (seconds: number, powerW = 210) => {
      for (let i = 0; i < seconds * 60; i++) { now += 1000 / 60; rec.tick({ ...riding, powerW }, DEFAULT_PROFILE); }
    };
    run(10);
    rec.lap();
    run(20, 300);
    rec.lap();
    rec.lap(); // twice at the same sample: one mark
    run(10, 150);
    rec.tick({ ...riding, scene: Scene.SUMMARY }, DEFAULT_PROFILE);
    const ride = rec.last!;
    expect(ride.laps).toHaveLength(2);
    const decoder = new Decoder(Stream.fromByteArray(Array.from(toFit(ride))));
    const { messages: decoded, errors } = decoder.read();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const messages = decoded as Record<string, any[]>;
    expect(errors).toEqual([]);
    const laps = messages.lapMesgs ?? [];
    expect(laps).toHaveLength(3);
    expect(laps.map((l) => l.totalTimerTime)).toEqual([10, 20, 10]);
    expect(laps[1].avgPower).toBe(300);
    const total = laps.reduce((sum, l) => sum + l.totalDistance, 0);
    expect(total).toBeCloseTo(messages.sessionMesgs?.[0]?.totalDistance, 0);
    expect(messages.sessionMesgs?.[0]?.numLaps).toBe(3);
    const xml = toTcx(ride);
    expect(xml.match(/<Lap /g)).toHaveLength(3);
    expect(xml.match(/<Trackpoint>/g)).toHaveLength(ride.samples.length);
  });

  it('computes the FIT CRC', () => {
    expect(fitCrc(new Uint8Array([]))).toBe(0);
    const file = toFit(recordRide());
    expect(fitCrc(file)).toBe(0); // CRC over data + appended CRC is zero
  });
});
