// Text panels for the cart (H2C.PANEL): the host composes the text, the
// cart only draws it, so new screens (results, cup standings, kit) cost no
// cart tokens. A line starting with '*' is highlighted.

import { encodeText } from '../bridge/mailbox';

/** PANEL payload: top y, then the lines separated by '\n' (empty payload: hide). */
export function panelPayload(lines: string[], y = 42): number[] {
  if (!lines.length) return [];
  const out = [y];
  lines.forEach((line, i) => {
    if (i) out.push(10);
    out.push(...encodeText(line, 24));
  });
  return out;
}

/** The finishing order as panel lines, you highlighted. */
export function resultLines(ids: number[], me: number, nameOf: (id: number) => string): string[] {
  return ids.slice(0, 16).map((id, i) => `${id === me ? '*' : ''}${i + 1}. ${id === me ? 'you' : nameOf(id)}`);
}

/** A cup race's finishing order with the points each place got (none: a life was lost). */
export function cupResultLines(head: string[], ids: number[], me: number, nameOf: (id: number) => string, points: (id: number, i: number) => number): string[] {
  return [...head, ...ids.slice(0, 8).map((id, i) => {
    const p = points(id, i);
    return `${id === me ? '*' : ''}${i + 1}. ${id === me ? 'you' : nameOf(id)}${p ? ` +${p}` : ''}`;
  })];
}

/** Cup standings, best first: [id, points]. */
export function cupStandingsLines(head: string, standings: [number, number][], me: number, nameOf: (id: number) => string): string[] {
  return [head, ...standings.slice(0, 8).map(([id, p], i) => `${id === me ? '*' : ''}${i + 1}. ${id === me ? 'you' : nameOf(id)} ${p}`)];
}

/** The standings' first line: the round, or after the last race how you did. */
export function cupHead(round: number, races: number, over: boolean, place: number, lost = false, lives = ''): string {
  if (!over) return `cup ${round}/${races}${lives}`;
  if (lost) return 'cup lost';
  return place === 1 ? '*you win the cup!' : place ? `*cup: p${place}` : 'cup over';
}
