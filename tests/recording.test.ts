import { describe, expect, it } from 'vitest';
import { Scene } from '../src/bridge/layout';
import { DEFAULT_PROFILE } from '../src/physics/ride';
import { Recorder, SAVE_EVERY_S, recoverRides, type RecorderInput } from '../src/record/recorder';
import { summarize } from '../src/record/ride';
import { MemoryRideStore } from '../src/record/store';
import { toTcx, tcxFileName } from '../src/record/tcx';

const T0 = Date.UTC(2026, 11, 5, 18, 0, 0);
const riding: RecorderInput = { scene: Scene.RIDING, gradePct: 2, gear: 12, powerW: 200, cadenceRpm: 90, heartRate: 140, speedKmh: 36 };

function setup() {
  const store = new MemoryRideStore();
  let now = T0;
  const rec = new Recorder(store, () => now);
  /** ticks at 60 Hz for `seconds` */
  const run = (input: RecorderInput, seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) { now += 1000 / 60; rec.tick(input, DEFAULT_PROFILE); }
  };
  return { store, rec, run };
}

describe('Recorder', () => {
  it('asks for a game picture every n ridden seconds, not while paused', async () => {
    const { store, rec, run } = setup();
    rec.snapEveryS = 10;
    const shots: number[] = [];
    rec.onShot = (rideId, t) => { shots.push(t); void store.putShot({ rideId, t, blob: new Blob(['x']) }); };
    run(riding, 25);
    run({ ...riding, scene: Scene.PAUSED }, 30);
    run(riding, 16);
    expect(shots).toHaveLength(4); // at 10, 20, 30 and 40 ridden seconds
    const id = rec.ride!.id;
    expect(await store.shots(id)).toHaveLength(4);
    run({ ...riding, scene: Scene.PAUSED }, 1);
    run({ ...riding, scene: Scene.MENU }, 1); // discard
    expect(await store.shots(id)).toHaveLength(0);
  });

  it('records 1 Hz samples while riding, nothing while paused, and finishes on the summary', async () => {
    const { store, rec, run } = setup();
    run(riding, 30);
    run({ ...riding, scene: Scene.PAUSED }, 20);
    run(riding, 30);
    run({ ...riding, scene: Scene.SUMMARY }, 1);
    const ride = rec.last;
    expect(ride?.status).toBe('done');
    expect(ride?.samples.length).toBeGreaterThanOrEqual(59);
    expect(ride?.samples.length).toBeLessThanOrEqual(61);
    const sum = summarize(ride!);
    expect(sum.distanceM).toBeGreaterThan(580); // ~60 s at 10 m/s, up to the last sample
    expect(sum.distanceM).toBeLessThanOrEqual(600);
    expect(sum.elevationGainM).toBeCloseTo(12, 0); // 2 % of 600 m
    expect(sum.avgPowerW).toBe(200);
    expect((await store.list())[0]?.status).toBe('done');
  });

  it('saves while riding, so a crash loses at most a few seconds', async () => {
    const { store, run } = setup();
    run(riding, SAVE_EVERY_S * 3 + 5);
    const saved = (await store.list())[0];
    expect(saved?.status).toBe('recording');
    expect(saved?.samples.length).toBeGreaterThanOrEqual(SAVE_EVERY_S * 3);
    const { recovered, rides } = await recoverRides(store);
    expect(recovered).toBe(1);
    expect(rides).toEqual(await store.list());
    expect((await store.list())[0]?.status).toBe('recovered');
  });

  it('names every ride by its own route, though the title comes after the start', () => {
    const { rec, run } = setup();
    run(riding, 1);
    rec.setTitle('HARBOR FLATS');
    run(riding, 5);
    run({ ...riding, scene: Scene.SUMMARY }, 1);
    expect(rec.last?.title).toBe('HARBOR FLATS');
    run({ ...riding, scene: Scene.MENU }, 1);
    run(riding, 1); // the next ride starts, its PROFILE message still under way
    rec.setTitle('QUARRY HILL');
    expect(rec.ride?.title).toBe('QUARRY HILL');
  });

  it('records nothing while the cart stands still, and saves before the page may be killed', async () => {
    const { store, rec, run } = setup();
    run(riding, 15);
    run({ ...riding, asleep: true }, 600);
    const saved = (await store.list())[0];
    expect(saved?.samples).toHaveLength(rec.ride!.samples.length);
    expect(saved?.samples.length).toBeLessThanOrEqual(16);
    run(riding, 15);
    expect(rec.ride?.samples.length).toBeLessThanOrEqual(31);
    expect(rec.ride?.samples.at(-1)?.distanceM).toBeLessThanOrEqual(301);
  });

  it('drops a ride discarded from the pause menu', async () => {
    const { store, rec, run } = setup();
    run(riding, 25);
    run({ ...riding, scene: Scene.PAUSED }, 1);
    run({ ...riding, scene: Scene.MENU }, 1);
    await Promise.resolve();
    expect(rec.ride).toBeNull();
    expect(await store.list()).toEqual([]);
  });
});

describe('TCX export', () => {
  it('writes trackpoints with power, cadence, heart rate and speed', () => {
    const { rec, run } = setup();
    run(riding, 5);
    run({ ...riding, scene: Scene.SUMMARY }, 1);
    const xml = toTcx(rec.last!);
    expect(xml).toContain('<Activity Sport="Biking">');
    expect(xml).toContain('<Id>2026-12-05T18:00:00Z</Id>');
    expect(xml).toContain('<ns3:Watts>200</ns3:Watts>');
    expect(xml).toContain('<HeartRateBpm><Value>140</Value></HeartRateBpm>');
    expect(xml).toContain('<Cadence>90</Cadence>');
    expect(xml).toContain('<ns3:Speed>10.00</ns3:Speed>');
    expect(xml.match(/<Trackpoint>/g)?.length).toBe(rec.last!.samples.length);
    expect(tcxFileName(rec.last!)).toBe('zwoft-2026-12-05-18-00.tcx');
  });
});
