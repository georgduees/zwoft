import type { Server } from 'node:http';

export interface ZwoftApiConfig {
  port: number;
  publicUrl: string;
  clientId: string;
  clientSecret: string;
  stravaBase: string;
  allowedOrigins: string[];
  siteUrl?: string;
  /** the event schedule (JSON); none = no events */
  eventsFile?: string;
  /** where event results are kept; none = in memory only */
  resultsFile?: string;
  /** request bodies held in memory at once (bytes), default MAX_BODIES */
  maxBodies?: number;
}
export const MAX_RESULTS: number;
/** request bodies held in memory at once (bytes) */
export const MAX_BODIES: number;
/** open room connections */
export const MAX_CONNECTIONS: number;
export const VERSION: string;
export function readEnvFile(file: string): Record<string, string>;
export function loadConfig(env?: Record<string, string | undefined>): ZwoftApiConfig;
export function createServer(config?: ZwoftApiConfig): Server & { rooms: import('./rooms.mjs').Rooms };
