// The race cart's text HUD (H2C.HUD): the host writes place and lap (or
// the warm-up and start countdown), the kit line, the effects and the
// action chip from the race messages it passes on; the cart only draws the
// lines, so their wording costs no cart tokens.
//
// Payload: three blocks separated by '|' (tile top left, effects in the
// middle, chip), lines by '\n'; every line starts with its colour as
// a character (48 + PICO-8 colour: '9' accent, '=' sub, ';' green).

import { CRIT } from '../../server/crit.mjs';
import { encodeText } from '../bridge/mailbox';

const C = { TXT: 7, RED: 8, ACC: 9, SUB2: 6, GRN: 11, BLU: 12, SUB: 13 };
const ITEMS = ['turbo', 'tacks', 'shield', 'draft', 'wind'];
/** effect bit 2^n: text, colour */
const EFFECTS: [string, number][] = [
  ['turbo!', C.ACC], ['flat!', C.RED], ['shield', C.BLU], ['draft!', C.GRN],
  ['headwind', C.SUB2], ['boost!', C.GRN], ['pushing', C.SUB2], ['pushed!', C.GRN],
];
/** effect bit -> its duration (s) for the time-left bar; FLAT ends by pumping, BOOST and pushes vary */
const FX_S: Record<number, number> = { 0: CRIT.fxS[1] ?? 5, 2: CRIT.fxS[4] ?? 8, 3: CRIT.fxS[8] ?? 6, 4: CRIT.fxS[16] ?? 6 };
/** characters of a full time-left bar */
const BAR = 5;
/** the pull bank (%) a boost needs */
const BOOST_PCT = 16;

const line = (colour: number, text: string) => String.fromCharCode(48 + colour) + text;

/**
 * HUD blocks from the last RACE [phase, left, lap, laps, place, field, item, fx], ENERGY [%, bottles, bars],
 * PULL [bank %], your cup points (null: no cup) and each effect's share of time left (bit -> 0-1, a bar).
 */
export function hudBlocks(race: number[], energy: number[] | null, pull: number[] | null, cupPoints: number | null = null, fxLeft: Record<number, number> = {}): string[][] {
  const [ph = 0, left = 0, lap = 0, laps = 0, place = 0, field = 0, item = 0, fx = 0] = race;
  const tile = ph > 2
    ? [line(C.ACC, `p${place}/${field}${cupPoints === null ? '' : ` ${cupPoints}pt`}`), line(C.TXT, `lap ${lap}/${laps}`)]
    : [line(C.SUB, ph === 1 ? 'warm-up' : 'start'), line(C.TXT, left > 200 ? `${left - 200}m` : `${left}s`)];
  if (ph === 3 && energy) tile.push(line(C.SUB, `${energy[1]}btl ${energy[2]}bar`));
  const effects = EFFECTS.flatMap(([t, c], i) => {
    if (!(fx & (1 << i))) return [];
    const share = fxLeft[i];
    return [line(c, share === undefined ? t : `${t} ${'='.repeat(Math.max(1, Math.ceil(share * BAR)))}`)];
  });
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
  /** your cup points (null: no cup) */
  cupPoints: number | null = null;
  /** when each timed effect bit came on (ms) */
  private fxOn: Record<number, number> = {};
  private sent = '';

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** A race message passed to the cart, or 'tick' (time-left bars, cup points); the HUD payload when it changed. */
  see(kind: 'race' | 'energy' | 'pull' | 'tick', payload: number[] = []): number[] | null {
    if (kind !== 'tick') this[kind] = payload;
    if (!this.race) return null;
    const fx = this.race[7] ?? 0;
    const t = this.now();
    const fxLeft: Record<number, number> = {};
    for (const [bit, s] of Object.entries(FX_S)) {
      const i = Number(bit);
      if (!(fx & (1 << i))) { delete this.fxOn[i]; continue; }
      this.fxOn[i] ??= t;
      fxLeft[i] = Math.max(0, 1 - (t - this.fxOn[i]!) / 1000 / s);
    }
    const p = hudPayload(hudBlocks(this.race, this.energy, this.pull, this.cupPoints, fxLeft));
    if (p.join() === this.sent) return null;
    this.sent = p.join();
    return p;
  }

  /** A new cart: the next message sends the HUD again, a new race starts empty. */
  reset(): void {
    this.race = this.energy = this.pull = null;
    this.cupPoints = null;
    this.fxOn = {};
    this.sent = '';
  }
}
