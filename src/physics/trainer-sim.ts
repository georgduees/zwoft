// A simulated rider on a smart trainer, for the mock trainer (?mock=1) and
// the demo rider without devices. Like a real direct-drive trainer with
// virtual shifting: the bike stays in one physical gear (50x17), the
// flywheel turns with the cadence, and the trainer brakes as hard as the
// road it simulates (SIM grade, which includes the virtual gear's offset).
// So shifting up at the same cadence means more watts, and the game's
// physics turns that into more speed. In ERG the trainer holds the target.

import { estimateRequiredPowerW } from './power';
import { WHEEL_CIRCUMFERENCE_M } from './ride';

/** the physical gear on the trainer: 50x17 */
export const TRAINER_RATIO = 50 / 17;
export const SIM_RIDER_KG = 75;
export const SIM_BIKE_KG = 8;

/** Flywheel speed in km/h for a cadence. */
export function flywheelKmh(cadenceRpm: number, ratio = TRAINER_RATIO): number {
  return (cadenceRpm / 60) * ratio * WHEEL_CIRCUMFERENCE_M * 3.6;
}

/** Watts the simulated rider produces at this cadence against the trainer. */
export function simulatedPowerW(cadenceRpm: number, trainer: { mode: 'sim' | 'erg'; gradePct: number; targetW: number }): number {
  if (cadenceRpm <= 0) return 0;
  if (trainer.mode === 'erg') return trainer.targetW;
  return Math.round(estimateRequiredPowerW({
    speedKmh: flywheelKmh(cadenceRpm), gradePct: trainer.gradePct, riderKg: SIM_RIDER_KG, bikeMassKg: SIM_BIKE_KG,
  }));
}

/** The simulated rider's cadence: around 88 rpm, slowly varying. */
export function simulatedCadence(ms: number): number {
  return 88 + 5 * Math.sin(ms / 7000);
}
