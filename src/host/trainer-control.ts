// Decides which FTMS command to send from the cart's ride state, rate
// limited so the trainer is not flooded (one command per MIN_INTERVAL_MS).
//  - riding in SIM: grade (scaled by the trainer difficulty, descents
//    softened, then shifted by the virtual gear), when it changed by >= GRADE_STEP or every
//    KEEPALIVE_MS
//  - riding in ERG: target power, when it changed by >= POWER_STEP
//    with the route's rolling resistance and wind (scaled like the grade);
//    the grade moves at most MAX_GRADE_CHANGE per command, so crests and
//    dips ramp in instead of jolting the trainer
//  - not riding (menu, pause, summary): flat road once, which also
//    releases ERG

import { Scene, TrainerMode } from '../bridge/layout';
import type { RideState } from '../bridge/live';
import { MAX_GRADE, MIN_GRADE, shiftedGrade } from './gears';
import { trainerGrade } from '../physics/ride';
import { ASPHALT } from '../physics/route-env';

export const MIN_INTERVAL_MS = 1000;
export const KEEPALIVE_MS = 10_000;
export const GRADE_STEP = 0.2;
export const POWER_STEP = 3;
/** most the trainer grade moves per command, % */
export const MAX_GRADE_CHANGE = 1.5;
/** a wind change worth a command, m/s */
export const WIND_STEP = 0.5;

export type TrainerCommand =
  | { kind: 'grade'; gradePct: number; crr: number; windMps: number }
  | { kind: 'power'; watts: number };

export class TrainerControl {
  /** share of the road grade the trainer simulates, % (the host sets the rider's choice) */
  difficultyPct = 100;
  /** extra grade from CRIT items (turbo lighter, flat heavier), % (the CRIT session caps it) */
  offsetPct = 0;
  /** the surface's rolling resistance and the wind against the rider, m/s (the host sets them while riding) */
  crr = ASPHALT;
  windMps = 0;
  private last: TrainerCommand | null = null;
  /** commands failed in a row: the wanted state is sent again, after 2, 4, 8, then every 10 s */
  private failures = 0;
  private lastAt = -Infinity;

  /** Forget what was sent, e.g. after (re)connecting a trainer. */
  reset(): void {
    this.last = null;
    this.lastAt = -Infinity;
    this.failures = 0;
  }

  /** How the last command went. Unanswered or refused ones are repeated: ERG targets and the flat road have no keep-alive. */
  result(ok: boolean): void {
    this.failures = ok ? 0 : this.failures + 1;
  }

  next(state: RideState, now: number): TrainerCommand | null {
    if (now - this.lastAt < MIN_INTERVAL_MS) return null;
    const riding = state.scene === Scene.RIDING;
    let wanted: TrainerCommand;
    if (riding && state.trainerMode === TrainerMode.ERG) {
      wanted = { kind: 'power', watts: Math.round(state.targetPowerW) };
    } else if (riding && state.trainerMode === TrainerMode.SIM) {
      const last = this.last;
      let grade = Math.max(MIN_GRADE, Math.min(MAX_GRADE, shiftedGrade(trainerGrade(state.gradePct, this.difficultyPct), state.gear) + this.offsetPct));
      if (last?.kind === 'grade') grade = Math.max(last.gradePct - MAX_GRADE_CHANGE, Math.min(last.gradePct + MAX_GRADE_CHANGE, grade));
      const scale = Math.min(Math.max(this.difficultyPct, 0), 100) / 100;
      wanted = { kind: 'grade', gradePct: Math.round(grade * 10) / 10, crr: this.crr, windMps: Math.round(this.windMps * scale * 10) / 10 };
    } else {
      wanted = { kind: 'grade', gradePct: 0, crr: ASPHALT, windMps: 0 };
    }

    const last = this.last;
    let send = !last || last.kind !== wanted.kind;
    if (!send && last && wanted.kind === 'power' && last.kind === 'power') {
      send = Math.abs(wanted.watts - last.watts) >= POWER_STEP;
    } else if (!send && last && wanted.kind === 'grade' && last.kind === 'grade') {
      const changed = Math.abs(wanted.gradePct - last.gradePct) >= GRADE_STEP
        || Math.abs(wanted.windMps - last.windMps) >= WIND_STEP || wanted.crr !== last.crr;
      send = changed || (riding && now - this.lastAt >= KEEPALIVE_MS);
    }
    if (!send && this.failures) send = now - this.lastAt >= Math.min(KEEPALIVE_MS, MIN_INTERVAL_MS * 2 ** this.failures);
    if (!send) return null;
    this.last = wanted;
    this.lastAt = now;
    return wanted;
  }
}
