import type { Track } from '../tracks.mjs';
import type { CritRace, CritEvent, PrimeType } from '../crit.mjs';
export const PRIMES: { points: number[]; climbMinGrade: number; chaseM: Record<PrimeType, number> };
export function primesOf(track: Track, laps: number, lapM?: number): { type: PrimeType; m: number }[];
export function reset(race: CritRace): void;
export function cross(race: CritRace, moves: { r: { id: number }; before: number; m: number }[]): CritEvent[];
export function leader(race: CritRace, type: PrimeType): { id: number; points: number } | null;
export function chase(race: CritRace, b: { m: number }): PrimeType | null;
