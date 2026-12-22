// First-race tips: a toast says what a key does at the moment it is useful,
// until the rider has done it once (remembered across rides), and at most
// a few races each. One tip at a time, a pause between them, so the toasts
// never pile up. The cart needs nothing new: tips are host toasts.

export const COACH = {
  /** seconds between two tips */
  gapS: 12,
  /** a tip is shown in at most this many races, learned or not */
  maxRaces: 3,
  /** seconds into the race before the first tip (the start is busy) */
  startS: 8,
  /** energy (%) under which drinking is worth a tip */
  drinkPct: 70,
  /** energy (%) from which the boost tip comes (a boost costs a third) */
  boostPct: 60,
};

export type Tip = 'lane' | 'wheel' | 'boost' | 'drink';

export const TIPS: Record<Tip, string> = {
  lane: 'tip: <> switch lane',
  wheel: 'tip: ride on a wheel = draft',
  boost: 'tip: x = boost, 1/3 energy',
  drink: 'tip: z = drink, +25% energy',
};

/** What the race looks like this second. */
export interface CoachState {
  /** in the race (not warm-up, countdown or result) */
  racing: boolean;
  lane: number;
  /** slipstream share now (0-1) */
  draft: number;
  energyPct: number;
  /** an item in hand (X fires it first) */
  item: boolean;
}

const KEY = 'zwoft.coach';

interface Saved {
  learned: Tip[];
  races: Partial<Record<Tip, number>>;
}

export class Coach {
  private saved: Saved;
  private raceS = 0;
  private lastTipS = -Infinity;
  private lane: number | null = null;
  /** tips shown in this race */
  private shown = new Set<Tip>();

  constructor(private readonly memory?: Pick<Storage, 'getItem' | 'setItem'>) {
    let s: Partial<Saved> = {};
    try { s = JSON.parse(memory?.getItem(KEY) ?? '{}') as Partial<Saved>; } catch { /* start fresh */ }
    this.saved = { learned: s.learned ?? [], races: s.races ?? {} };
  }

  /** The rider did it: no more tips for it. */
  learn(tip: Tip): void {
    if (this.saved.learned.includes(tip)) return;
    this.saved.learned.push(tip);
    this.save();
  }

  learned(tip: Tip): boolean {
    return this.saved.learned.includes(tip);
  }

  /** A new race starts: every tip may come once more. */
  newRace(): void {
    this.raceS = 0;
    this.lastTipS = -Infinity;
    this.lane = null;
    this.shown.clear();
  }

  /** Once a second: the tip to show now, if any. */
  step(s: CoachState, dtS = 1): string | null {
    if (!s.racing) return null;
    this.raceS += dtS;
    if (this.lane !== null && s.lane !== this.lane) this.learn('lane');
    this.lane = s.lane;
    if (s.draft > 0.05) this.learn('wheel');
    if (this.raceS < COACH.startS || this.raceS - this.lastTipS < COACH.gapS) return null;
    const due: Tip[] = [];
    if (s.energyPct >= COACH.boostPct && !s.item) due.push('boost');
    if (s.energyPct < COACH.drinkPct) due.push('drink');
    due.push('wheel', 'lane');
    const tip = due.find((t) => !this.learned(t) && !this.shown.has(t) && (this.saved.races[t] ?? 0) < COACH.maxRaces);
    if (!tip) return null;
    this.shown.add(tip);
    this.lastTipS = this.raceS;
    this.saved.races[tip] = (this.saved.races[tip] ?? 0) + 1;
    this.save();
    return TIPS[tip];
  }

  private save(): void {
    this.memory?.setItem(KEY, JSON.stringify(this.saved));
  }
}
