// ENERGY for people in races (docs/crit.md): one bar, the same W' model
// as the bots (server/crit-bots.mjs), relative to your own FTP, so ARCADE
// and REAL feel the same. It drains above FTP and refills below (faster
// the emptier it is, twice as fast in the slipstream); BOOST costs a
// third. Under CRACK you are cracked: your game power is capped at 85 %
// FTP until RECOVER is back. Never the trainer: only the game speed.
// Bottles: +25 % each, BOTTLES a race, one more from the feed zone's
// musette. The host runs this for you alone (against bots and in rooms
// alike), the cart shows it (H2C.ENERGY).

export const ENERGY = {
  /** W' at the reference FTP (250 W): about a puncheur bot's */
  wPrimeJ: 18000,
  refFtpW: 250,
  crack: 0.12,
  recover: 0.4,
  /** cracked: game power capped at this share of FTP */
  crackedFtp: 0.85,
  /** refilling in the slipstream: times as fast */
  draft: 2,
  /** BOOST: this share of the bar (= PULL.boostShare, server/rules/pull.mjs) */
  boost: 1 / 3,
  bottles: 2,
  /** a bottle: a quarter of the bar over s seconds */
  bottle: { j: 4500, s: 3 },
} as const;

export class Energy {
  /** W' left, J (reference FTP) */
  w: number = ENERGY.wPrimeJ;
  cracked = false;
  bottles: number = ENERGY.bottles;
  /** bottles being drunk: J per second and seconds left */
  private feeding: { jps: number; left: number }[] = [];

  /** Full bar and fresh bottles (a race starts). */
  reset(): void {
    this.w = ENERGY.wPrimeJ;
    this.cracked = false;
    this.bottles = ENERGY.bottles;
    this.feeding = [];
  }

  /** 0..100 */
  get pct(): number { return Math.round((this.w / ENERGY.wPrimeJ) * 100); }
  get eating(): boolean { return this.feeding.length > 0; }

  /** `rel`: your power / your FTP; `racing`: drains only in the race, else only refills; `draft`: in a slipstream (refills faster). */
  step(rel: number, dtS: number, racing = true, draft = false): void {
    const over = (racing ? rel - 1 : Math.min(rel - 1, 0)) * ENERGY.refFtpW;
    const max = ENERGY.wPrimeJ;
    this.w -= (over > 0 ? over : over * 0.6 * (1 - this.w / max / 2) * (draft ? ENERGY.draft : 1)) * dtS;
    for (const f of this.feeding) {
      const s = Math.min(dtS, f.left);
      this.w += f.jps * s;
      f.left -= s;
    }
    this.feeding = this.feeding.filter((f) => f.left > 0);
    this.w = Math.max(0, Math.min(max, this.w));
    if (this.w < max * ENERGY.crack) this.cracked = true;
    else if (this.w > max * ENERGY.recover) this.cracked = false;
  }

  /** The musette: a bottle, up to the starting number. Returns whether one was added. */
  refill(): boolean {
    if (this.bottles >= ENERGY.bottles) return false;
    this.bottles++;
    return true;
  }

  /** Drinks a bottle if you have one; false if not. */
  drink(): boolean {
    if (this.bottles <= 0) return false;
    this.bottles -= 1;
    this.feeding.push({ jps: ENERGY.bottle.j / ENERGY.bottle.s, left: ENERGY.bottle.s });
    return true;
  }

  /** BOOST is paid from the bar: true (and paid) if a third is left. */
  boost(): boolean {
    const cost = ENERGY.wPrimeJ * ENERGY.boost;
    if (this.w < cost) return false;
    this.w -= cost;
    return true;
  }

  /** Your watts as the game counts them: capped while cracked. */
  cap(watts: number, ftpW: number): number {
    return this.cracked ? Math.min(watts, ftpW * ENERGY.crackedFtp) : watts;
  }

  /** H2C.ENERGY payload: pct, bottles, 0 (bars, gone), flags (1 cracked, 2 drinking). */
  payload(): number[] {
    return [this.pct, this.bottles, 0, (this.cracked ? 1 : 0) | (this.eating ? 2 : 0)];
  }
}
