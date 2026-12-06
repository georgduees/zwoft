// What the spectator page shows, from what the room sends: standings,
// the phase line and where everybody is on the course. No DOM here.

import { CRIT } from '../../server/crit.mjs';
import { BOT_PROFILES, BOT_TYPES } from '../../server/crit-bots.mjs';
import type { Peer } from '../net/room-client';
import { along, profile, type Route } from '../net/routes';

/** Jersey colours, in the cart's order (ORANGE … WHITE) */
export const JERSEY_COLORS = ['#ff6c24', '#29adff', '#ff004d', '#00e436', '#ffec27', '#ff77a8', '#fff1e8'];
export const BOT_ID0 = 200;
const PHASE_NAMES = ['', 'WARM-UP', 'COUNTDOWN', 'RACE', 'RESULT'];

export interface Row {
  id: number;
  name: string;
  bot: boolean;
  color: string;
  /** metres ridden (race metres in a crit) */
  m: number;
  lap: number;
  /** metres behind the rider in front of the list, 0 for the first */
  gapM: number;
  speedKmh: number;
  wattsPerKg: number;
  finished: boolean;
}

/**
 * Standings: in a crit the referee's order (finishers first), elsewhere by
 * distance. `distance(peer)` gives the extrapolated distance.
 */
export function standings(peers: Peer[], distance: (p: Peer) => number | null, order: number[] | null, laps: number, lapM = CRIT.lapM): Row[] {
  const rows = peers.map((p): Row => {
    const m = distance(p) ?? 0;
    return {
      id: p.id, name: p.name, bot: p.id >= BOT_ID0, color: JERSEY_COLORS[p.jersey % JERSEY_COLORS.length]!,
      m, lap: laps ? Math.min(laps, Math.floor(m / lapM) + 1) : 0, gapM: 0,
      speedKmh: p.state?.speedKmh ?? 0, wattsPerKg: p.state?.wattsPerKg ?? 0,
      finished: laps > 0 && m >= laps * lapM,
    };
  });
  if (order?.length) {
    const rank = new Map(order.map((id, i) => [id, i]));
    rows.sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999) || b.m - a.m);
  } else {
    rows.sort((a, b) => b.m - a.m);
  }
  const lead = rows.find((r) => !r.finished);
  for (const r of rows) r.gapM = lead && !r.finished ? Math.max(0, lead.m - r.m) : 0;
  return rows;
}

/** The phase line: "WARM-UP 12 s", "COUNTDOWN 3", "LAP 2/3", "RESULT"; group rides: "". */
export function phaseLine(race: number[] | null): string {
  if (!race || !race[0]) return '';
  const [phase = 0, left = 0, lap = 0, laps = 0] = race;
  if (phase === 3) return `LAP ${lap}/${laps}`;
  if (phase === 2) return `COUNTDOWN ${left}`;
  if (phase === 1) return `WARM-UP ${left > 200 ? `${left - 200} min` : `${left} s`}`;
  return PHASE_NAMES[phase] ?? '';
}

/** A bot's rider type by its name ("sprinter"), or "bot". */
export function botLabel(name: string): string {
  const p = BOT_PROFILES.find((b) => b.name === name.toUpperCase());
  return p ? BOT_TYPES[p.type].label.toLowerCase() : 'bot';
}

/** Where a rider is on the course picture: x and y in pixels. */
export function coursePoint(route: Route, m: number, w: number, h: number): { x: number; y: number } {
  const p = along(route, m);
  return { x: p * (w - 1), y: courseY(route, p, h) };
}

export function courseY(route: Route, p: number, h: number): number {
  // the profile spans about 0.2..0.8; leave room above for names
  return Math.round(h - 6 - (profile(route, p) - 0.2) / 0.6 * (h - 30));
}
