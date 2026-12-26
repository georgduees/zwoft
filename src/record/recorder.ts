// Records rides from the cart's scene: a ride starts when the cart starts
// riding, pauses keep it open, the summary scene finishes it, and leaving a
// paused ride for the menu (DISCARD) drops it. Saved every SAVE_EVERY_S
// seconds, so a crash or reload loses at most that much.

import { Scene } from '../bridge/layout';
import type { RiderProfile } from '../physics/ride';
import type { Ride, Sample } from './ride';
import type { RideStore } from './store';

export const SAVE_EVERY_S = 10;
/** cart setting SNAPSHOT (OFF/10S/30S/60S) -> seconds */
export const SNAP_EVERY_S = [0, 10, 30, 60];

export interface RecorderInput {
  scene: number;
  gradePct: number;
  gear: number;
  powerW: number;
  cadenceRpm: number;
  heartRate: number;
  speedKmh: number;
  /** the cart stands still (hidden page, player paused): its pins are old, nothing is ridden */
  asleep?: boolean;
}

export class Recorder {
  ride: Ride | null = null;
  /** title for the next ride (route or workout name) */
  title = '';
  /** the last finished ride (export from the summary) */
  last: Ride | null = null;
  private lastScene: number = Scene.MENU;
  private nextSample = 0;
  private lastAt: number | null = null;
  private distanceM = 0;
  private altitudeM = 0;
  private unsaved = 0;
  /** take a game picture every n ridden seconds (0 = off) */
  snapEveryS = 0;
  /** called when a picture is due; the page grabs the canvas */
  onShot: (rideId: string, t: number) => void = () => {};

  constructor(
    private readonly store: RideStore,
    private readonly clock: () => number = () => Date.now(),
    private readonly onError: (error: unknown) => void = () => {},
  ) {}

  /**
   * Title for the ride (route or workout name). The cart's message can
   * arrive a few frames after riding started, so a running ride without a
   * title takes it too.
   */
  setTitle(title: string): void {
    this.title = title;
    if (this.ride && !this.ride.title) this.ride.title = title || undefined;
  }

  /** Call every host tick. */
  tick(input: RecorderInput, profile: RiderProfile): void {
    const now = this.clock();
    const scene = input.scene;
    const riding = scene === Scene.RIDING && !input.asleep;
    if (riding && !this.ride) this.begin(now, profile);
    if (this.ride && riding) {
      const dt = this.lastAt === null ? 0 : Math.min((now - this.lastAt) / 1000, 1);
      const meters = (input.speedKmh / 3.6) * dt;
      this.distanceM += meters;
      this.altitudeM += meters * input.gradePct / 100;
      this.lastAt = now;
      if (now >= this.nextSample) {
        // 1 Hz; after a pause start a fresh second instead of catching up
        this.nextSample = now - this.nextSample >= 1000 ? now + 1000 : this.nextSample + 1000;
        this.sample(now, input);
      }
    } else {
      // a pause (a hidden page may be killed): what is not saved yet
      if (this.lastAt !== null && this.unsaved && scene !== Scene.SUMMARY) this.save();
      this.lastAt = null; // no distance, no samples
    }
    if (this.ride && scene !== this.lastScene) {
      if (scene === Scene.SUMMARY) this.finish();
      else if (scene === Scene.MENU && this.lastScene === Scene.PAUSED) this.discard();
    }
    this.lastScene = scene;
  }

  /** Starts a new lap with the next sample (CRIT start, laps, finish). */
  lap(): void {
    const ride = this.ride;
    if (!ride) return;
    const at = ride.samples.length;
    if (!ride.laps) ride.laps = [];
    if (ride.laps.at(-1) !== at) ride.laps.push(at);
  }

  private begin(now: number, profile: RiderProfile): void {
    this.ride = { id: `ride-${now}`, startedAt: now, status: 'recording', profile: { ...profile }, title: this.title || undefined, samples: [] };
    this.distanceM = 0;
    this.altitudeM = 0;
    this.nextSample = now;
    this.lastAt = null;
    this.unsaved = 0;
  }

  private sample(now: number, input: RecorderInput): void {
    const ride = this.ride as Ride;
    const sample: Sample = {
      t: now,
      powerW: Math.round(input.powerW),
      cadenceRpm: Math.round(input.cadenceRpm),
      heartRate: Math.round(input.heartRate),
      speedKmh: Math.round(input.speedKmh * 10) / 10,
      distanceM: Math.round(this.distanceM * 10) / 10,
      altitudeM: Math.round(this.altitudeM * 10) / 10,
      gear: input.gear,
    };
    ride.samples.push(sample);
    if (this.snapEveryS && ride.samples.length % this.snapEveryS === 0) this.onShot(ride.id, now);
    if (++this.unsaved >= SAVE_EVERY_S) this.save();
  }

  private save(): void {
    if (!this.ride) return;
    this.unsaved = 0;
    this.store.put(this.ride).catch(this.onError);
  }

  private finish(): void {
    const ride = this.ride as Ride;
    ride.status = 'done';
    this.save();
    this.last = ride;
    this.ride = null;
    this.title = ''; // the next ride's title arrives after it started (setTitle)
  }

  private discard(): void {
    const ride = this.ride as Ride;
    this.ride = null;
    this.title = '';
    this.store.delete(ride.id).catch(this.onError);
  }
}

/** On page load: rides still "recording" were cut off by a crash or reload. Returns all rides, so the page reads them once. */
export async function recoverRides(store: RideStore): Promise<{ recovered: number; rides: Ride[] }> {
  let recovered = 0;
  const rides: Ride[] = [];
  for (const ride of await store.list()) {
    if (ride.status === 'recording') {
      if (!ride.samples.length) {
        await store.delete(ride.id);
        continue;
      }
      ride.status = 'recovered';
      await store.put(ride);
      recovered++;
    }
    rides.push(ride);
  }
  return { recovered, rides };
}
