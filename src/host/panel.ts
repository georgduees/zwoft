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
