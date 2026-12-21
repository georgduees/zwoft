import type { CritEvent, CritRace } from './crit.mjs';
import type { Bot, CritBots } from './crit-bots.mjs';

export const Action: { USE: 0; PUMP: 1; THROW: 2; PUSH: 3 };
export type Update = ['race' | 'pull' | 'repair', number[]];

export class CritCore {
  constructor(options?: { seed?: number; track?: number; once?: boolean; botId0?: number; strength?: number; skill?: string; rubber?: boolean; field?: number; laps?: number });
  race: CritRace;
  bots: CritBots;
  field: number;
  t: number;
  set pedaling(fn: (id: number) => boolean);
  join(id: number, name: string): void;
  leave(id: number): void;
  refill(humans: number): { added: Bot[]; removed: number[] };
  step(dtS: number, humans: Map<number, number>): { events: CritEvent[]; result: number[] | null; tacks: number[] | null };
  setLane(id: number, lane: number): boolean;
  act(id: number, action?: number, q?: number): CritEvent[];
  raceState(id: number): number[];
  updates(id: number): Update[];
  watchState(): number[];
}
