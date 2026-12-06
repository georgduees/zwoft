export interface ScheduledEvent {
  id: string; name: string; route: number; fair?: 'arcade' | 'real'; pens?: boolean; minutes?: number;
  days?: number[]; time?: string; every?: 'hour'; minute?: number;
}
export interface Schedule { timezone?: string; events: ScheduledEvent[] }
export const OPEN_BEFORE_MS: number;
export const OPEN_AFTER_MS: number;
export const PENS: [string, number][];
export function penFor(ftpW: number, riderKg: number): string;
export function tzOffsetMin(timeZone: string, ms: number): number;
export function zonedMs(timeZone: string, y: number, m: number, d: number, hh: number, mm: number): number;
export function eventCode(id: string, startMs: number, pen?: string): string;
export function occurrences(schedule: Schedule, fromMs: number, toMs: number): { event: ScheduledEvent; start: number }[];
export function startRooms(event: ScheduledEvent, start: number): { pen: string; code: string }[];
export function findEvent(schedule: Schedule, code: string, now: number): { event: ScheduledEvent; start: number; pen: string } | null;
export function resultKey(id: string, start: number, pen?: string): string;
