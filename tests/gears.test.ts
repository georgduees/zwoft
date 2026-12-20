import { describe, expect, it } from 'vitest';
import { GEAR_COUNT, MAX_GRADE, MIN_GRADE, NEUTRAL_GEAR, gearRatio, shiftedGrade } from '../src/host/gears';
import { TrainerControl } from '../src/host/trainer-control';
import { Scene, TrainerMode } from '../src/bridge/layout';

describe('virtual gears', () => {
  it('spans a 2x12 road range, getting harder with every gear', () => {
    expect(gearRatio(1)).toBeCloseTo(1);
    expect(gearRatio(GEAR_COUNT)).toBeCloseTo(50 / 11);
    for (let g = 2; g <= GEAR_COUNT; g++) expect(gearRatio(g)).toBeGreaterThan(gearRatio(g - 1));
  });

  it('rides the real grade in the neutral gear and shifts it otherwise', () => {
    expect(shiftedGrade(3, NEUTRAL_GEAR)).toBeCloseTo(3);
    expect(shiftedGrade(3, 0)).toBe(3); // off
    expect(shiftedGrade(3, NEUTRAL_GEAR + 4)).toBeGreaterThan(5);
    expect(shiftedGrade(3, NEUTRAL_GEAR - 4)).toBeLessThan(1);
    expect(shiftedGrade(18, GEAR_COUNT)).toBe(MAX_GRADE);
    expect(shiftedGrade(-8, 1)).toBe(MIN_GRADE);
  });

  it('a shift alone triggers a new SIM command', () => {
    const c = new TrainerControl();
    const ride = (gear: number) => ({ gradePct: 2, trainerMode: TrainerMode.SIM, targetPowerW: 0, scene: Scene.RIDING, gear });
    expect(c.next(ride(NEUTRAL_GEAR), 0)).toEqual({ kind: 'grade', gradePct: 2, crr: 0.004, windMps: 0 });
    expect(c.next(ride(NEUTRAL_GEAR), 1500)).toBeNull();
    const shifted = c.next(ride(NEUTRAL_GEAR + 1), 3000);
    expect(shifted?.kind === 'grade' && shifted.gradePct).toBeGreaterThan(2);
  });
});
