// ENERGY for people in races (docs/crit.md): the same W' model as the bots
// (server/crit-bots.mjs), relative to your own FTP, so ARCADE and REAL feel
// the same. It drains above FTP and refills below (faster the emptier it
// is); under CRACK you are cracked: your game power is capped at 85 % FTP
// until RECOVER is back. Never the trainer: only the game speed.
// Food: a bottle is quick and small, a bar slow and big. Everybody starts
// each race with BOTTLES bottles and BARS bars; the host runs this for you
// alone (against bots and in rooms alike), the cart shows it (H2C.ENERGY).

export const ENERGY = {
  /** W' at the reference FTP (250 W): about a puncheur bot's */
  wPrimeJ: 18000,
  refFtpW: 250,
  crack: 0.12,
  recover: 0.4,
  /** cracked: game power capped at this share of FTP */
  crackedFtp: 0.85,
  bottles: 2,
  bars: 2,
  bottle: { j: 2500, s: 3 },
  bar: { j: 7000, s: 20 },
} as const;

export const Food = { BOTTLE: 0, BAR: 1 } as const;
export type FoodKind = (typeof Food)[keyof typeof Food];

export class Energy {
  /** W' left, J (reference FTP) */
  w: number = ENERGY.wPrimeJ;
  cracked = false;
  bottles: number = ENERGY.bottles;
  bars: number = ENERGY.bars;
  /** food being taken in: J per second and seconds left */
  private feeding: { jps: number; left: number }[] = [];

  /** Full tank and fresh kit (a race starts). */
  reset(): void {
    this.w = ENERGY.wPrimeJ;
    this.cracked = false;
    this.bottles = ENERGY.bottles;
    this.bars = ENERGY.bars;
    this.feeding = [];
  }

  /** 0..100 */
  get pct(): number { return Math.round((this.w / ENERGY.wPrimeJ) * 100); }
  get eating(): boolean { return this.feeding.length > 0; }

  /** `rel`: your power / your FTP; `racing`: drains only in the race, else only refills. */
  step(rel: number, dtS: number, racing = true): void {
    const over = (racing ? rel - 1 : Math.min(rel - 1, 0)) * ENERGY.refFtpW;
    const max = ENERGY.wPrimeJ;
    this.w -= (over > 0 ? over : over * 0.6 * (1 - this.w / max / 2)) * dtS;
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

  /** The musette: a bottle and a bar more, at most the starting kit. */
  /** The musette: a bottle and a bar, up to the starting kit. Returns what was added. */
  refill(): { bottle: boolean; bar: boolean } {
    const bottle = this.bottles < ENERGY.bottles;
    const bar = this.bars < ENERGY.bars;
    if (bottle) this.bottles++;
    if (bar) this.bars++;
    return { bottle, bar };
  }

  /** Takes a bottle or a bar if you have one; false if not. */
  take(kind: FoodKind): boolean {
    const food = kind === Food.BAR ? ENERGY.bar : ENERGY.bottle;
    if (kind === Food.BAR ? this.bars <= 0 : this.bottles <= 0) return false;
    if (kind === Food.BAR) this.bars -= 1;
    else this.bottles -= 1;
    this.feeding.push({ jps: food.j / food.s, left: food.s });
    return true;
  }

  /** Your watts as the game counts them: capped while cracked. */
  cap(watts: number, ftpW: number): number {
    return this.cracked ? Math.min(watts, ftpW * ENERGY.crackedFtp) : watts;
  }

  /** H2C.ENERGY payload: pct, bottles, bars, flags (1 cracked, 2 eating). */
  payload(): number[] {
    return [this.pct, this.bottles, this.bars, (this.cracked ? 1 : 0) | (this.eating ? 2 : 0)];
  }
}
