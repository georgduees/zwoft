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
}
export const MAX_RESULTS: number;
export const VERSION: string;
export function readEnvFile(file: string): Record<string, string>;
export function loadConfig(env?: Record<string, string | undefined>): ZwoftApiConfig;
export function createServer(config?: ZwoftApiConfig): Server & { rooms: import('./rooms.mjs').Rooms };
