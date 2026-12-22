export interface CritTrack { laps: number; boxesM: number[] }
export interface Track { name: string; km: number; a: number; f: number; u?: number; crit?: CritTrack }
export const TRACKS: Track[];
export function trackOf(n: number): Track | undefined;
export const CRIT_TRACKS: number[];
export function profile(t: Track, p: number): number;
export function along(t: Track, m: number): number;
export function gradeAt(t: Track, m: number): number;
export function feedZoneM(t: Track): number;
