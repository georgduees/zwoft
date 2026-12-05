// Virtual shifting: the cart picks one of GEAR_COUNT virtual gears, the host
// turns it into a grade offset for the trainer in SIM mode. A higher gear
// feels like a steeper road, a lower gear like a flatter one; NEUTRAL_GEAR
// rides the real grade. Ratios run geometrically from a small climbing gear
// (34/34) to a big sprint gear (50/11) like a 2x12 road drivetrain.

export const GEAR_COUNT = 24;
export const NEUTRAL_GEAR = 12;
const LOW_RATIO = 34 / 34;
const HIGH_RATIO = 50 / 11;
/** grade change per doubling of the gear ratio, in % */
export const GRADE_PER_OCTAVE = 6;
export const MIN_GRADE = -10;
export const MAX_GRADE = 20;

/** Gear ratio (chainring / sprocket) of gear 1..GEAR_COUNT. */
export function gearRatio(gear: number): number {
  const g = Math.min(Math.max(gear, 1), GEAR_COUNT);
  return LOW_RATIO * (HIGH_RATIO / LOW_RATIO) ** ((g - 1) / (GEAR_COUNT - 1));
}

/** Grade the trainer simulates in this gear; gear 0 = virtual shifting off. */
export function shiftedGrade(gradePct: number, gear: number): number {
  if (!gear) return gradePct;
  const offset = GRADE_PER_OCTAVE * Math.log2(gearRatio(gear) / gearRatio(NEUTRAL_GEAR));
  return Math.min(Math.max(gradePct + offset, MIN_GRADE), MAX_GRADE);
}
