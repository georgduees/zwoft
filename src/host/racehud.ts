// The race cart's text HUD (H2C.HUD): the host writes place and lap (or
// the warm-up and start countdown), the kit line, the effects and the
// action chip from the race messages it passes on; the cart only draws the
// lines, so their wording costs no cart tokens.
//
// Payload: five blocks separated by '|' (tile top left, effects in the
// middle, chip, the pump or tube prompt, the kit bars' names), lines by '\n'; every line starts with its colour as
// a character (48 + PICO-8 colour: '9' accent, '=' sub, ';' green).

import { CRIT } from '../../server/crit.mjs';
import { encodeText } from '../bridge/mailbox';

const C = { TXT: 7, RED: 8, ACC: 9, YEL: 10, SUB2: 6, GRN: 11, BLU: 12, SUB: 13 };
const ITEMS = ['turbo', 'tacks', 'shield', 'draft', 'wind'];
/** a timing press as the prompt shows it for STROKE_MS: [colour, word] by quality 0-2 */
const STROKE: [number, string][] = [[C.RED, 'miss'], [C.YEL, 'good'], [C.GRN, 'perfect!']];
const STROKE_MS = 700;
/** effect bit 2^n: text, colour */
const EFFECTS: [string, number][] = [
  ['turbo!', C.ACC], ['flat!', C.RED], ['shield', C.BLU], ['draft!', C.GRN],
  ['headwind', C.SUB2], ['boost!', C.GRN], ['pushing', C.SUB2], ['pushed!', C.GRN],
];
/** effect bit -> its duration (s) for the time-left bar; FLAT ends by pumping, BOOST and pushes vary */
const FX_S: Record<number, number> = { 0: CRIT.fxS[1] ?? 5, 2: CRIT.fxS[4] ?? 8, 3: CRIT.fxS[8] ?? 6, 4: CRIT.fxS[16] ?? 6 };
/** tacks this close ahead on your lane: a warning */
const TACKS_WARN_M = 40;
/** characters of a full time-left bar */
const BAR = 5;
/** the energy (%) a boost needs: a third of the bar (src/host/energy.ts) */
const BOOST_PCT = 34;

/** Cup jersey badges (primes.ts Badge bits): bit, short name, colour (the cart draws the same colours). */
const BADGES: [number, string, number][] = [[1, 'yellow', C.YEL], [2, 'green', C.GRN], [4, 'dots', C.RED], [8, 'white', C.TXT]];

const line = (colour: number, text: string) => String.fromCharCode(48 + colour) + text;

/**
 * HUD blocks from the last RACE [phase, left, lap, laps, place, field, item, fx], ENERGY [%, bottles, bars],
 * PULL [bank %], your cup points (null: no cup) and each effect's share of time left (bit -> 0-1, a bar).
 */
export function hudBlocks(race: number[], energy: number[] | null, pull: number[] | null, cupPoints: number | null = null, fxLeft: Record<number, number> = {}, repair: number[] | null = null, tacksAhead = false, stroke: number | null = null, badges = 0): string[][] {
  const [ph = 0, left = 0, lap = 0, laps = 0, place = 0, field = 0, item = 0, fx = 0] = race;
  const tile = ph > 2
    ? [line(C.ACC, `p${place}/${field}${cupPoints === null ? '' : ` ${cupPoints}pt`}`), line(C.TXT, `lap ${lap}/${laps}`)]
    : [line(C.SUB, ph === 1 ? 'warm-up' : 'start'), line(C.TXT, left > 200 ? `${left - 200}m` : `${left}s`)];
  if (ph === 3 && energy) tile.push(line(C.SUB, `${energy[1]} btl`));
  // the cup jerseys you hold (your own kit stays; the others show a badge over the head)
  const held = BADGES.filter(([bit]) => badges & bit);
  if (held.length) tile.push(line(held[0]![2], held.map(([, n]) => n).join(' ')));
  // tacks on your lane just ahead: the warning first
  const effects = (tacksAhead ? [line(C.RED, 'tacks! <>')] : []).concat(EFFECTS.flatMap(([t, c], i) => {
    if (!(fx & (1 << i))) return [];
    const share = fxLeft[i];
    return [line(c, share === undefined ? t : `${t} ${'='.repeat(Math.max(1, Math.ceil(share * BAR)))}`)];
  }));
  const chip = item > 0 ? [line(C.ACC, `${ITEMS[item - 1]} x`)] : ph === 3 && (energy?.[0] ?? 0) >= BOOST_PCT ? [line(C.GRN, 'boost x')] : [];
  // REPAIR [flat % (255 none), tubes, 1 can throw / 2 feed zone]: the timing bar's prompt
  const [flat = 255, , can = 0] = repair ?? [];
  // a timing press just made: how it went, right where you look (pump: with the tyre's %)
  const hit = stroke === null ? null : line(STROKE[stroke]![0], `${STROKE[stroke]![1]}${flat <= 100 ? ` ${flat}%` : ''}`);
  const prompt = ph !== 3 || !repair || (flat > 100 && !can) ? []
    : hit ? [hit] : flat <= 100 ? [line(C.RED, `pump x ${flat}%`)] : [line(C.GRN, can > 1 ? 'food! x' : 'tube! x')];
  // the kit panel's one bar, energy (red: cracked); its name says who tows on your wheel
  const towing = pull?.[1] ?? 0;
  const kit = ph !== 3 || !energy ? [] : [line((energy[3] ?? 0) & 1 ? C.RED : C.YEL, towing > 0 ? `tow${towing}` : 'energy')];
  return [tile, effects, chip, prompt, kit];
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
  private repair: number[] | null = null;
  /** tacks on the road (TACKS: race metres, lane in the top bits) */
  private tacks: { m: number; lane: number }[] = [];
  /** where you ride: race metres and lane (set every tick) */
  me = { m: 0, lane: 1 };
  /** your cup points (null: no cup) */
  cupPoints: number | null = null;
  /** your cup jersey badges (primes.ts Badge bits) */
  badges = 0;
  /** when each timed effect bit came on (ms) */
  private fxOn: Record<number, number> = {};
  /** the last timing press (pump, tube, food): quality 0-2 and when (ms) */
  private press: { q: number; at: number } | null = null;
  private sent = '';

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** A race message passed to the cart, or 'tick' (time-left bars, cup points); the HUD payload when it changed. */
  see(kind: 'race' | 'energy' | 'pull' | 'repair' | 'tacks' | 'tick', payload: number[] = []): number[] | null {
    if (kind === 'tacks') {
      this.tacks = [];
      for (let i = 1; i + 1 < payload.length; i += 2) this.tacks.push({ m: payload[i]! + (payload[i + 1]! & 63) * 256, lane: payload[i + 1]! >> 6 });
    } else if (kind !== 'tick') this[kind] = payload;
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
    const stroke = this.press && t - this.press.at < STROKE_MS ? this.press.q : null;
    const p = hudPayload(hudBlocks(this.race, this.energy, this.pull, this.cupPoints, fxLeft, this.repair, this.tacksAhead(), stroke, this.badges));
    if (p.join() === this.sent) return null;
    this.sent = p.join();
    return p;
  }

  /** A timing press (pump, tube, food) of quality q (0 miss, 1 good, 2 perfect): the prompt shows how it went. */
  stroke(q: number): number[] | null {
    this.press = { q: Math.max(0, Math.min(2, q)), at: this.now() };
    return this.see('tick');
  }

  /** Tacks on your lane within TACKS_WARN_M ahead (the cart draws them, the HUD warns). */
  private tacksAhead(): boolean {
    return this.tacks.some((t) => t.lane === this.me.lane && t.m - this.me.m > 0 && t.m - this.me.m < TACKS_WARN_M);
  }

  /** A new cart: the next message sends the HUD again, a new race starts empty. */
  reset(): void {
    this.race = this.energy = this.pull = this.repair = null;
    this.tacks = [];
    this.cupPoints = null;
    this.badges = 0;
    this.fxOn = {};
    this.press = null;
    this.sent = '';
  }
}
