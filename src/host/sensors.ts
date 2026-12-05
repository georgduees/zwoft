// Merges the connected sensors into one set of live values.
// Priority: power meter > trainer for power, cadence sensor > trainer for
// cadence, HR strap > trainer for heart rate. Values older than STALE_MS
// count as missing. Power and cadence are averaged over 3 s for display.

import type { SensorData, SensorKind } from '../ble/devices';
import { createSmoother } from '../physics/smooth';
import type { LiveSensors } from '../bridge/live';

export const STALE_MS = 3000;
export const SAMPLE_MS = 100;
const WINDOW = 3000 / SAMPLE_MS;

type Field = keyof SensorData;
interface Reading { value: number; at: number }

const PRIORITY: Record<Field, SensorKind[]> = {
  powerW: ['power', 'trainer'],
  cadenceRpm: ['cadence', 'trainer'],
  heartRate: ['hr', 'trainer'],
  speedKmh: ['trainer'],
};

export class SensorHub {
  private readings = new Map<string, Reading>();
  private power = createSmoother(WINDOW);
  private cadence = createSmoother(WINDOW);
  private lastSample = -Infinity;
  private smoothed: LiveSensors = { powerW: 0, cadenceRpm: 0, heartRate: 0, speedKmh: 0 };

  /** Stores a sensor update. */
  push(kind: SensorKind, data: SensorData, now: number): void {
    for (const [field, value] of Object.entries(data) as [Field, number | undefined][]) {
      if (value !== undefined && Number.isFinite(value)) this.readings.set(`${kind}.${field}`, { value, at: now });
    }
  }

  /** Forgets everything a sensor reported (e.g. after it disconnected). */
  drop(kind: SensorKind): void {
    for (const key of [...this.readings.keys()]) if (key.startsWith(`${kind}.`)) this.readings.delete(key);
  }

  /** Latest fresh value of a field by source priority, or undefined. */
  current(field: Field, now: number): number | undefined {
    for (const kind of PRIORITY[field]) {
      const r = this.readings.get(`${kind}.${field}`);
      if (r && now - r.at <= STALE_MS) return r.value;
    }
    return undefined;
  }

  /** Raw (unsmoothed) values, 0 when missing; for recording. */
  raw(now: number): LiveSensors {
    return {
      powerW: Math.max(0, this.current('powerW', now) ?? 0),
      cadenceRpm: this.current('cadenceRpm', now) ?? 0,
      heartRate: this.current('heartRate', now) ?? 0,
      speedKmh: this.current('speedKmh', now) ?? 0,
    };
  }

  /** Display values; power/cadence averaged over 3 s. Call often, samples every 100 ms. */
  live(now: number): LiveSensors {
    if (now - this.lastSample >= SAMPLE_MS) {
      this.lastSample = now;
      const raw = this.raw(now);
      this.smoothed = {
        powerW: this.power.push(raw.powerW),
        cadenceRpm: this.cadence.push(raw.cadenceRpm),
        heartRate: raw.heartRate,
        speedKmh: raw.speedKmh,
      };
    }
    return this.smoothed;
  }
}
