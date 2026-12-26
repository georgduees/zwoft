import type { EventEmitter } from 'node:events';
export const ROOM_ALPHABET: string;
export const NEAR_M: number;
export const FAR_EVERY_MS: number;
export const MAX_WATCHERS: number;
/** rooms at once */
export const MAX_ROOMS: number;
/** a rider whose connection dropped in a race rides on this long (s) and can resume */
export const AWAY_S: number;
/** a rider silent this long (ms) has lost the connection */
export const SILENT_MS: number;
export interface RoomConn extends EventEmitter { send(bytes: Uint8Array): void; close(code?: number): void }
export interface EventResult {
  key: string; id: string; name: string; pen: string; route: number; start: number; fair: 'arcade' | 'real';
  riders: { place: number; name: string; bot: boolean; timeS: number | null; km: number }[];
}
export class Rooms {
  constructor(options?: { maxRiders?: number; maxRooms?: number; now?: () => number; schedule?: () => import('./events.mjs').Schedule | null; onResult?: (record: EventResult) => void });
  onResult: (record: EventResult) => void;
  rooms: Map<string, { code: string; route: number; public: boolean; riders: Map<number, unknown>; watchers: Set<unknown>; event: { id: string; name: string; start: number; pen: string; fair: string } | null; crit: (import('./crit-session.mjs').CritCore & { real: boolean }) | null }>;
  attach(conn: RoomConn): unknown;
  list(): { code: string; route: number; riders: number }[];
  info(code: string): { code: string; route: number; riders: number; watching: number; names: string[] } | null;
  /** moves CRIT races on (bots, referee, race state); call ~5 times a second */
  tick(now?: number): void;
}
