import type { Track } from './tracks.mjs';
export const Phase: { OFF: 0; WARMUP: 1; COUNTDOWN: 2; RACE: 3; RESULT: 4 };
export const Item: { NONE: 0; TURBO: 1; TACKS: 2; SHIELD: 3; DRAFT: 4; WIND: 5 };
export const DEFAULT_TRACK: number;
export const Fx: { TURBO: 1; FLAT: 2; SHIELD: 4; DRAFT: 8; WIND: 16; BOOST: 32 };
export const CRIT: {
  lapM: number; laps: number; warmupS: number; countdownS: number; resultS: number; closeS: number; botCloseS: number;
  boxesM: number[]; fxS: Record<number, number>; tacksBackM: number; tacksS: number;
  pull: { maxM: number; share: number; capJ: number; minJ: number; rateW: number; cda: number };
  repair: { tubes: number; tubeS: number; patchS: number; graceS: number; pump: number[]; pumpGapS: number; helpM: number; helpPct: number; throwBackM: number; throwAheadM: number; throwJ: number; throwPct: number };
};

export function rng(seed: number): () => number;
export function leftWire(left: number): number;

export interface CritRider {
  id: number; name: string; bot: boolean; m: number; item: number;
  fx: Map<number, number>; finished: number | null; racing: boolean;
  bank?: number; towing?: number; tubes: number; flat: { pct: number; patch: boolean; pumpAt: number } | null;
}
export interface Hazard { m: number; by: number; until: number; gone: boolean }
export type CritEvent =
  | { kind: 'phase'; phase: number }
  | { kind: 'item'; id: number; item: number }
  | { kind: 'hit'; id: number; fx: number; by: number }
  | { kind: 'finish'; id: number; place: number }
  | { kind: 'use'; id: number; item: number }
  | { kind: 'boost'; id: number; s: number }
  | { kind: 'fixed'; id: number }
  | { kind: 'throw'; id: number; to: number; hit: boolean };

export class CritRace {
  constructor(options?: { seed?: number; track?: number; laps?: number; lapM?: number; once?: boolean });
  trackNo: number;
  track: Track;
  boxesM: number[];
  once: boolean;
  random: () => number;
  dodge: (id: number) => boolean;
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
  join(id: number, rider?: { name?: string; bot?: boolean }): void;
  leave(id: number): void;
  setPhase(phase: number, seconds: number): void;
  readonly left: number;
  /** tacks still on the road, race metres */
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
  pulls(field: unknown[], from: Map<number, number>, dtS: number): void;
  tick(t: number, distances: Map<number, number>): CritEvent[];
  start(): void;
  use(id: number): CritEvent[];
  roll(id: number): number;
  give(rider: CritRider, fx: number): void;
}
