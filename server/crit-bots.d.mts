import type { CritEvent, CritRace } from './crit.mjs';

export const REF: { ftpW: number; riderKg: number; heightCm: number; bikeKg: number };
export const CRIT_ROUTE: number;
export const FIELD: number;
export const REF_CDA: number;
export const DRAFT_CAP: number;
export const ITEM_GRADE_CAP: number;
export const FX_POWER: Record<number, number>;
export const FX_GRADE: Record<number, number>;
export function circuitGrade(m: number): number;
export function stepSpeed(v: number, powerW: number, gradePct: number, draft: number, dtS: number): number;
export function draftFactor(gaps: number[]): number;
export function fxPower(fx: number): number;
export function fxGrade(fx: number): number;

export interface BotProfile { name: string; jersey: number; share: number; cadence: number }
export const BOT_PROFILES: BotProfile[];
export interface Bot extends BotProfile { id: number; m: number; v: number; powerW: number; useAt: number | null }

export class CritBots {
  constructor(race: CritRace, options?: { id0?: number });
  race: CritRace;
  id0: number;
  list: Bot[];
  t: number;
  fill(n: number): { added: Bot[]; removed: number[] };
  tick(dtS: number, humans: number[]): void;
  useItems(humans: number[]): CritEvent[];
}
export { CRIT } from './crit.mjs';
