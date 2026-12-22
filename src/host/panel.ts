// Text panels for the cart (H2C.PANEL): the host composes the text, the
// cart only draws it, so new screens (results, cup standings, kit) cost no
// cart tokens. A line starting with '*' is highlighted.

import { encodeText } from '../bridge/mailbox';

/** Panels stay between the top HUD row and the screen's bottom. */
const PANEL_TOP = 26;
const PANEL_BOTTOM = 127;

/** PANEL payload: top y, then the lines separated by '\n' (empty payload: hide). The cart's
 * tile is 4 + 6 per line high: a panel too tall for y moves up (not over the top HUD row at
 * 26) and what still does not fit is cut. */
export function panelPayload(lines: string[], y = 42): number[] {
  if (!lines.length) return [];
  lines = lines.slice(0, PANEL_LINES);
  y = Math.max(PANEL_TOP, Math.min(y, PANEL_BOTTOM - 4 - lines.length * 6));
  const out = [y];
  lines.forEach((line, i) => {
    if (i) out.push(10);
    out.push(...encodeText(line, 24));
  });
  return out;
}

/** Characters a panel line holds (the cart's tile: 64 px of 4 px letters, the 16th touches the border). */
export const PANEL_W = 15;
/** Lines a panel holds (from the top HUD row down). */
export const PANEL_LINES = Math.floor((PANEL_BOTTOM - PANEL_TOP - 4) / 6);

/** A panel line around a name, the name cut ('ann.') so the line fits; '*' (highlight) is not drawn. */
export function fit(star: boolean, pre: string, name: string, post = ''): string {
  const room = Math.max(2, PANEL_W - pre.length - post.length);
  return `${star ? '*' : ''}${pre}${name.length > room ? `${name.slice(0, room - 1)}.` : name}${post}`;
}

/** The finishing order as panel lines, you highlighted; at most `max`, and you always in them (last, if you placed further back). */
export function resultLines(ids: number[], me: number, nameOf: (id: number) => string, max = PANEL_LINES): string[] {
  const line = (id: number, i: number) => fit(id === me, `${i + 1}. `, id === me ? 'you' : nameOf(id));
  const out = ids.slice(0, max).map(line);
  const mine = ids.indexOf(me);
  if (mine >= max && max > 0) out[max - 1] = line(me, mine);
  return out;
}

/** Sprint and climb winners under a result ('sprint: bolt 8'), or a cup's jerseys with their names (JERSEYS: 'green: bolt 13'). */
export function primeLines(leaders: { sprint: [number, number] | null; climb: [number, number] | null }, me: number, nameOf: (id: number) => string, names: Record<'sprint' | 'climb', string> = { sprint: 'sprint', climb: 'climb' }): string[] {
  const out: string[] = [];
  for (const type of ['sprint', 'climb'] as const) {
    const l = leaders[type];
    if (l) out.push(fit(l[0] === me, `${names[type]}: `, l[0] === me ? 'you' : nameOf(l[0]), ` ${l[1]}`));
  }
  return out;
}

/** The cup's jerseys: green for the sprints, dots for the climbs (short: a panel line holds PANEL_W characters). */
export const JERSEYS = { sprint: 'green', climb: 'dots' };

/**
 * The cup's jerseys under its standings: yellow (the leader), green, dots,
 * white (best mean effort, % of the own FTP); after the last race also who
 * won the most races ('wins: bolt 2').
 */
export function jerseyLines(standings: [number, number][], leaders: { sprint: [number, number] | null; climb: [number, number] | null }, white: [number, number] | null, wins: Map<number, number> | null, me: number, nameOf: (id: number) => string): string[] {
  const who = (id: number) => (id === me ? 'you' : nameOf(id));
  const out: string[] = [];
  const lead = standings[0];
  if (lead) out.push(fit(lead[0] === me, 'yellow: ', who(lead[0]), ` ${lead[1]}`));
  out.push(...primeLines(leaders, me, nameOf, JERSEYS));
  if (white) out.push(fit(white[0] === me, 'white: ', who(white[0]), ` ${white[1]}%`));
  let most: [number, number] | null = null;
  for (const [id, n] of wins ?? []) if (!most || n > most[1]) most = [id, n];
  if (most) out.push(fit(most[0] === me, 'wins: ', who(most[0]), ` ${most[1]}`));
  return out;
}

/** A prime as a toast: yours with the points, otherwise only who won it. */
export function primeToast(type: string, id: number, place: number, points: number, me: number, nameOf: (id: number) => string): string | null {
  const what = type === 'sprint' ? 'sprint' : 'climb';
  if (id === me) return `${what}: ${place === 1 ? '1st' : place === 2 ? '2nd' : '3rd'} +${points}`;
  return place === 1 ? `${nameOf(id)} takes the ${what}` : null;
}

/** Your points in a cup race, explained: the total, then place, help and effort (with the effort's FTP band). */
export function cupPointsLines(place: number, help: number, effort: number, band: string): string[] {
  return [`*you +${place + help + effort} points`, `place+${place} help+${help}`, `effort+${effort} ${band}`];
}

/** A cup race's finishing order with the points each place got. */
export function cupResultLines(head: string[], ids: number[], me: number, nameOf: (id: number) => string, points: (id: number, i: number) => number): string[] {
  return [...head, ...ids.slice(0, 8).map((id, i) => {
    const p = points(id, i);
    return fit(id === me, `${i + 1}. `, id === me ? 'you' : nameOf(id), p ? ` +${p}` : '');
  })];
}

/** Cup standings, best first: [id, points]. */
export function cupStandingsLines(head: string, standings: [number, number][], me: number, nameOf: (id: number) => string): string[] {
  return [head, ...standings.slice(0, 8).map(([id, p], i) => fit(id === me, `${i + 1}. `, id === me ? 'you' : nameOf(id), ` ${p}`))];
}

/** The standings' first line: the round, or after the last race how you did. */
export function cupHead(round: number, races: number, over: boolean, place: number): string {
  if (!over) return `cup ${round}/${races}`;
  return place === 1 ? '*you win the cup!' : place ? `*cup: p${place}` : 'cup over';
}
