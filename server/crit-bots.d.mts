import type { CritEvent, CritRace } from './crit.mjs';

export const REF: { ftpW: number; riderKg: number; heightCm: number; bikeKg: number };
export const CRIT_ROUTE: number;
export const FIELD: number;
export const REF_CDA: number;
export const DRAFT_CAP: number;
export const ITEM_GRADE_CAP: number;
export const FX_POWER: Record<number, number>;
export const FX_GRADE: Record<number, number>;
export function circuitGrade(m: number, track?: import('./tracks.mjs').Track): number;
export interface Body { mass: number; cda: number }
export function cdaOf(kg: number, cm: number, aero?: number): number;
export function bodyOf(kg: number, cm: number, bikeKg?: number, aero?: number): Body;
export function stepSpeed(v: number, powerW: number, gradePct: number, draft: number, dtS: number, body?: Body): number;
export function draftFactor(gaps: number[], weights?: number[]): number;
export function fxPower(fx: number): number;
export function fxGrade(fx: number): number;

export type BotType = 'sprinter' | 'climber' | 'rouleur' | 'puncheur' | 'allrounder' | 'diesel' | 'hobby';
export interface BotTypeInfo { label: string; climb: number; flat: number; punch: number; sprint: number; sprintM: number; aero: number; cadence: number; wPrimeJ: number; attack: 'none' | 'climb' | 'long' | 'any' }
export const BOT_TYPES: Record<BotType, BotTypeInfo>;
export interface BotProfile { name: string; jersey: number; type: BotType; kg: number; cm: number; ftpW: number }
export const BOT_PROFILES: BotProfile[];
export const RACE_EFFORT: number;
export interface Skill { strength: number; react: [number, number]; tactic: number; dodge: number; rubber: { wait: number; chase: number } }
export const SKILL: Record<'EASY' | 'NORMAL' | 'HARD', Skill>;
export const SKILLS: string[];
export const RUBBER: { spreadM: number; holdS: [number, number]; deadM: number; fullM: number; finalM: number };
export const PEN_STRENGTH: Record<string, number>;
export interface Bot extends BotProfile {
  id: number; label: string; cadence: number; body: Body; m: number; v: number; powerW: number; useAt: number | null;
  wPrimeJ: number; w: number; cracked: boolean; attackUntil: number; goAt: number; attack: string; gotAt?: number; clever?: boolean; throwFor?: number;
  /** rubber band: push towards its spot around you (1 = none), the spot (m from you) and until when */
  band?: number; spot?: number; spotUntil?: number;
}
export function botPower(b: Bot, gradePct: number, left: number, phase: number, finished: boolean): number;

export class CritBots {
  constructor(race: CritRace, options?: { id0?: number; strength?: number; skill?: string; rubber?: boolean; seed?: number });
  strength: number;
  /** the bots' race watts x this (1; against bots alone the host eases it by your effort) */
  pace: number;
  skill: Skill;
  rubber: { wait: number; chase: number } | null;
  random: () => number;
  racePower(b: Bot, grade: number, humans: number[], wave: number): number;
  race: CritRace;
  id0: number;
  list: Bot[];
  t: number;
  fill(n: number): { added: Bot[]; removed: number[] };
  /** `humanLanes`: the people's lanes, in the order of `humans` */
  tick(dtS: number, humans: number[], humanLanes?: (number | undefined)[]): void;
  useItems(humans: number[]): CritEvent[];
}
export { CRIT } from './crit.mjs';
