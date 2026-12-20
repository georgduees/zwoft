// The race cart's text HUD (H2C.HUD): the host writes place and lap (or
// the warm-up and start countdown), the kit line, the effects and the
// action chip from the race messages it passes on; the cart only draws the
// lines, so their wording costs no cart tokens.
//
// Payload: three blocks separated by '|' (tile top left, effects in the
// middle, chip), lines by '\n'; every line starts with its colour as
// a character (48 + PICO-8 colour: '9' accent, '=' sub, ';' green).

import { encodeText } from '../bridge/mailbox';

const C = { TXT: 7, RED: 8, ACC: 9, SUB2: 6, GRN: 11, BLU: 12, SUB: 13 };
const ITEMS = ['turbo', 'tacks', 'shield', 'draft', 'wind'];
/** effect bit 2^n: text, colour */
const EFFECTS: [string, number][] = [
  ['turbo!', C.ACC], ['flat!', C.RED], ['shield', C.BLU], ['draft!', C.GRN],
  ['headwind', C.SUB2], ['boost!', C.GRN], ['pushing', C.SUB2], ['pushed!', C.GRN],
];
/** the pull bank (%) a boost needs */
const BOOST_PCT = 16;

const line = (colour: number, text: string) => String.fromCharCode(48 + colour) + text;

/** HUD blocks from the last RACE [phase, left, lap, laps, place, field, item, fx], ENERGY [%, bottles, bars] and PULL [bank %]. */
export function hudBlocks(race: number[], energy: number[] | null, pull: number[] | null): string[][] {
  const [ph = 0, left = 0, lap = 0, laps = 0, place = 0, field = 0, item = 0, fx = 0] = race;
  const tile = ph > 2
    ? [line(C.ACC, `p${place}/${field}`), line(C.TXT, `lap ${lap}/${laps}`)]
    : [line(C.SUB, ph === 1 ? 'warm-up' : 'start'), line(C.TXT, left > 200 ? `${left - 200}m` : `${left}s`)];
  if (ph === 3 && energy) tile.push(line(C.SUB, `${energy[1]}btl ${energy[2]}bar`));
  const effects = EFFECTS.filter((_, i) => fx & (1 << i)).map(([t, c]) => line(c, t));
  const chip = item > 0 ? [line(C.ACC, `${ITEMS[item - 1]} v`)] : ph === 3 && (pull?.[0] ?? 0) > BOOST_PCT ? [line(C.GRN, 'boost v')] : [];
  return [tile, effects, chip];
}

/** The blocks as the cart reads them (lines joined by 10, blocks by '|'). */
export function hudPayload(blocks: string[][]): number[] {
  const out: number[] = [];
  blocks.forEach((b, i) => {
    if (i) out.push(124);
    b.forEach((l, j) => {
      if (j) out.push(10);
      out.push(...encodeText(l, 24));
    });
  });
  return out;
}

/** Follows the race messages; `see` returns the HUD payload when it changed. */
export class RaceHud {
  private race: number[] | null = null;
  private energy: number[] | null = null;
  private pull: number[] | null = null;
  private sent = '';

  see(kind: 'race' | 'energy' | 'pull', payload: number[]): number[] | null {
    this[kind] = payload;
    if (!this.race) return null;
    const p = hudPayload(hudBlocks(this.race, this.energy, this.pull));
    if (p.join() === this.sent) return null;
    this.sent = p.join();
    return p;
  }

  /** A new cart: the next message sends the HUD again, a new race starts empty. */
  reset(): void {
    this.race = this.energy = this.pull = null;
    this.sent = '';
  }
}
