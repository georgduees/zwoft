// Ride physics for Zwoft: rider profile -> CdA, power + grade -> speed, and
// the grade the trainer should simulate. See docs/physics.md for sources.

import { integrateSpeedMps } from './power';

export interface RiderProfile {
  riderKg: number;
  heightCm: number;
  bikeKg: number;
  /** trainer difficulty 0..100 %: share of the road grade the trainer simulates */
  difficultyPct: number;
  /** functional threshold power, W (zones on the share image) */
  ftpW: number;
}

export const DEFAULT_PROFILE: RiderProfile = { riderKg: 75, heightCm: 178, bikeKg: 8, difficultyPct: 50, ftpW: 250 };

/** CdA (m²) of the reference rider on the hoods: 75 kg, 180 cm. */
export const REFERENCE_CDA = 0.32;
/** descents feel "empty" on a trainer, so only this share of a negative grade is sent */
export const DESCENT_FACTOR = 0.5;
/** distance per crank turn per unit of gear ratio (700x25c wheel), m */
export const WHEEL_CIRCUMFERENCE_M = 2.1;

/** Body surface area, DuBois & DuBois (1916), m². */
export function bodySurfaceArea(kg: number, cm: number): number {
  return 0.007184 * kg ** 0.425 * cm ** 0.725;
}

/**
 * Drag area scaled from the reference rider by body surface area, so
 * taller and heavier riders catch more wind. An assumption in line with
 * frontal area scaling with body size (Heil 2001), not a measured model.
 */
export function cdaFor(kg: number, cm: number): number {
  return REFERENCE_CDA * bodySurfaceArea(kg, cm) / bodySurfaceArea(75, 180);
}

/** Road grade -> grade for the trainer: difficulty scaling, softer descents. */
export function trainerGrade(gradePct: number, difficultyPct: number): number {
  const scaled = gradePct * Math.min(Math.max(difficultyPct, 0), 100) / 100;
  return scaled < 0 ? scaled * DESCENT_FACTOR : scaled;
}

/** Keeps the virtual rider's speed from power, grade and profile. */
export class RidePhysics {
  speedMps = 0;

  /** One step: speed after riding `dtS` seconds at `powerW` on `gradePct`. */
  /** `draft`: share of air drag saved in a slipstream, 0..1 (physics/draft.ts) */
  /** `rollingResistance` of the surface, `windMps` against the rider (negative: tailwind) */
  step(powerW: number, gradePct: number, dtS: number, profile: RiderProfile, draft = 0, rollingResistance = 0.004, windMps = 0): number {
    if (dtS <= 0) return this.speedMps;
    this.speedMps = integrateSpeedMps({
      speedMps: this.speedMps,
      powerW: Math.max(0, powerW),
      gradePct,
      riderKg: profile.riderKg,
      bikeMassKg: profile.bikeKg,
      cdaM2: cdaFor(profile.riderKg, profile.heightCm) * (1 - Math.min(Math.max(draft, 0), 0.9)),
      rollingResistance,
      windMps,
      dtS,
    });
    return this.speedMps;
  }

  /** Without power data: wheel speed from cadence and gear ratio, eased in. */
  fromCadence(cadenceRpm: number, gearRatio: number, dtS: number): number {
    const target = cadenceRpm / 60 * gearRatio * WHEEL_CIRCUMFERENCE_M;
    this.speedMps += (target - this.speedMps) * Math.min(1, dtS * 2);
    return this.speedMps;
  }

  stop(): void {
    this.speedMps = 0;
  }
}
