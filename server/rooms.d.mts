import type { EventEmitter } from 'node:events';
export const ROOM_ALPHABET: string;
export const NEAR_M: number;
export const FAR_EVERY_MS: number;
export const MAX_WATCHERS: number;
export interface RoomConn extends EventEmitter { send(bytes: Uint8Array): void; close(code?: number): void }
export class Rooms {
  constructor(options?: { maxRiders?: number; now?: () => number });
  rooms: Map<string, { code: string; route: number; public: boolean; riders: Map<number, unknown>; watchers: Set<unknown>; crit: { race: import('./crit.mjs').CritRace; bots: import('./crit-bots.mjs').CritBots; real: boolean } | null }>;
  attach(conn: RoomConn): unknown;
  list(): { code: string; route: number; riders: number }[];
  info(code: string): { code: string; route: number; riders: number; watching: number; names: string[] } | null;
  /** moves CRIT races on (bots, referee, race state); call ~5 times a second */
  tick(now?: number): void;
}
