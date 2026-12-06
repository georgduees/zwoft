// Decides which FTMS command to send from the cart's ride state, rate
// limited so the trainer is not flooded (one command per MIN_INTERVAL_MS).
//  - riding in SIM: grade (scaled by the trainer difficulty, descents
//    softened, then shifted by the virtual gear), when it changed by >= GRADE_STEP or every
//    KEEPALIVE_MS
//  - riding in ERG: target power, when it changed by >= POWER_STEP
//  - not riding (menu, pause, summary): flat road once, which also
//    releases ERG

import { Scene, TrainerMode } from '../bridge/layout';
import type { RideState } from '../bridge/live';
import { MAX_GRADE, MIN_GRADE, shiftedGrade } from './gears';
import { trainerGrade } from '../physics/ride';

export const MIN_INTERVAL_MS = 1000;
export const KEEPALIVE_MS = 10_000;
export const GRADE_STEP = 0.2;
export const POWER_STEP = 3;

export type TrainerCommand = { kind: 'grade'; gradePct: number } | { kind: 'power'; watts: number };

export class TrainerControl {
  /** share of the road grade the trainer simulates, % (the host sets the rider's choice) */
  difficultyPct = 100;
  /** extra grade from CRIT items (turbo lighter, flat heavier), % (the CRIT session caps it) */
  offsetPct = 0;
  private last: TrainerCommand | null = null;
  private lastAt = -Infinity;

  /** Forget what was sent, e.g. after (re)connecting a trainer. */
  reset(): void {
    this.last = null;
    this.lastAt = -Infinity;
  }

  next(state: RideState, now: number): TrainerCommand | null {
    if (now - this.lastAt < MIN_INTERVAL_MS) return null;
    const riding = state.scene === Scene.RIDING;
    let wanted: TrainerCommand;
    if (riding && state.trainerMode === TrainerMode.ERG) {
      wanted = { kind: 'power', watts: Math.round(state.targetPowerW) };
    } else if (riding && state.trainerMode === TrainerMode.SIM) {
      const grade = shiftedGrade(trainerGrade(state.gradePct, this.difficultyPct), state.gear) + this.offsetPct;
      wanted = { kind: 'grade', gradePct: Math.round(Math.max(MIN_GRADE, Math.min(MAX_GRADE, grade)) * 10) / 10 };
    } else {
      wanted = { kind: 'grade', gradePct: 0 };
    }

    const last = this.last;
    let send = !last || last.kind !== wanted.kind;
    if (!send && last && wanted.kind === 'power' && last.kind === 'power') {
      send = Math.abs(wanted.watts - last.watts) >= POWER_STEP;
    } else if (!send && last && wanted.kind === 'grade' && last.kind === 'grade') {
      const changed = Math.abs(wanted.gradePct - last.gradePct) >= GRADE_STEP;
      send = changed || (riding && now - this.lastAt >= KEEPALIVE_MS);
    }
    if (!send) return null;
    this.last = wanted;
    this.lastAt = now;
    return wanted;
  }
}
