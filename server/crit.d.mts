import type { Track } from './tracks.mjs';
export const Phase: { OFF: 0; WARMUP: 1; COUNTDOWN: 2; RACE: 3; RESULT: 4 };
export const Item: { NONE: 0; TURBO: 1; TACKS: 2; SHIELD: 3; DRAFT: 4; WIND: 5 };
export const DEFAULT_TRACK: number;
export const Fx: { TURBO: 1; FLAT: 2; SHIELD: 4; DRAFT: 8; WIND: 16; BOOST: 32; PUSHING: 64; PUSHED: 128 };
export const CRIT: {
  lapM: number; laps: number; warmupS: number; countdownS: number; resultS: number; closeS: number; botCloseS: number;
  boxesM: number[]; fxS: Record<number, number>; tacksBackM: number; tacksS: number;
  pull: { maxM: number; share: number; capJ: number; minJ: number; rateW: number; cda: number; boostS: number };
  lanes: { n: number; dodgeS: number; dodgeJ: number; push: { m: number; endM: number; maxS: number } };
  repair: { tubes: number; tubeS: number; patchS: number; graceS: number; pump: number[]; pumpGapS: number; helpM: number; helpPct: number; throwBackM: number; throwAheadM: number; throwJ: number; throwPct: number; motoS: number };
};

export function rng(seed: number): () => number;
export function leftWire(left: number): number;

export interface CritRider {
  id: number; name: string; bot: boolean; m: number; item: number;
  fx: Map<number, number>; finished: number | null; racing: boolean;
  bank?: number; towing?: number; towS?: number; tubes: number; flat: { pct: number; patch: boolean; pumpAt: number } | null;
  /** lane 0 left .. 2 right; the lane before the last switch and when */
  lane: number; laneFrom: number; laneT: number;
  push: { role: 'pushing' | 'pushed'; with: number } | null;
  graceUntil?: number;
  /** left after finishing: stays in the result of the running race */
  gone?: boolean;
  /** sprint and climb points this race */
  sprint?: number; climb?: number;
}
export type PrimeType = 'sprint' | 'climb';
export interface Prime { type: PrimeType; m: number; by: number[] }
export interface Hazard { m: number; lane: number; by: number; until: number; gone: boolean; dodged?: Set<number> }
export type CritEvent =
  | { kind: 'phase'; phase: number }
  | { kind: 'item'; id: number; item: number }
  | { kind: 'hit'; id: number; fx: number; by: number }
  | { kind: 'finish'; id: number; place: number }
  | { kind: 'use'; id: number; item: number }
  | { kind: 'boost'; id: number; s: number }
  | { kind: 'fixed'; id: number }
  | { kind: 'moto'; id: number }
  | { kind: 'throw'; id: number; to: number; hit: boolean }
  | { kind: 'dodge'; id: number; by: number }
  | { kind: 'push'; id: number; to: number }
  | { kind: 'pushEnd'; id: number; to: number | null }
  | { kind: 'prime'; type: PrimeType; id: number; place: number; points: number };

export class CritRace {
  constructor(options?: { seed?: number; track?: number; laps?: number; lapM?: number; once?: boolean });
  trackNo: number;
  track: Track;
  boxesM: number[];
  once: boolean;
  random: () => number;
  raceStart: number;
  firstFinish: number | null;
  readonly riders: Map<number, CritRider>;
  hazards: Hazard[];
  phase: number;
  phaseEnds: number;
  t: number;
  laps: number;
  lapM: number;
  result: number[];
  primes: Prime[];
  primeLeader(type: PrimeType): { id: number; points: number } | null;
  primeAhead(r: { m: number }): PrimeType | null;
  join(id: number, rider?: { name?: string; bot?: boolean }): void;
  leave(id: number): void;
  setPhase(phase: number, seconds: number): void;
  readonly left: number;
  /** tacks still on the road: race metres + lane × 16384 */
  readonly tacks: number[];
  fxOf(id: number): number;
  lapOf(id: number): number;
  order(): number[];
  placeOf(id: number): number;
  pullOf(id: number): { pct: number; towing: number };
  pedaling: (id: number) => boolean;
  puncture(r: CritRider): void;
  pump(id: number, q: number): CritEvent[];
  throwTarget(id: number): { id: number; m: number } | null;
  throwTube(id: number, q: number): CritEvent[];
  repairOf(id: number): [number, number, number];
  setLane(id: number, lane: number): boolean;
  push(id: number): CritEvent[];
  pushTarget(id: number): CritRider | null;
  pulls(field: unknown[], from: Map<number, number>, dtS: number): void;
  tick(t: number, distances: Map<number, number>): CritEvent[];
  start(): void;
  use(id: number, paid?: boolean): CritEvent[];
  roll(id: number): number;
  give(rider: CritRider, fx: number): void;
}
