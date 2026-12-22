import { describe, expect, it } from 'vitest';
import { COACH, Coach, TIPS, type CoachState } from '../src/host/coach';

const race: CoachState = { racing: true, lane: 1, draft: 0, energyPct: 100, item: false };
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
/** tips over n seconds of the same state */
const run = (c: Coach, s: CoachState, n: number) => Array.from({ length: n }, () => c.step(s)).filter(Boolean);

describe('first-race tips', () => {
  it('waits for the start, then one tip at a time with a gap', () => {
    const c = new Coach();
    c.newRace();
    expect(run(c, race, COACH.startS - 1)).toEqual([]);
    // fresh, no item: the boost first, then the wheel and the lanes
    const tips = run(c, race, COACH.gapS * 3 + 2);
    expect(tips).toEqual([TIPS.boost, TIPS.wheel, TIPS.lane]);
  });

  it('gives the tip that fits the moment first', () => {
    const c = new Coach();
    c.newRace();
    expect(run(c, { ...race, energyPct: 65 }, COACH.startS)).toEqual([TIPS.boost]);
    // with an item in hand X fires the item: no boost tip; low on energy: drink
    const d = new Coach();
    d.newRace();
    expect(run(d, { ...race, item: true, energyPct: 50 }, COACH.startS)).toEqual([TIPS.drink]);
  });

  it('stops a tip once the rider did it, and remembers that', () => {
    const mem = memory();
    const c = new Coach(mem);
    c.newRace();
    c.step(race);
    c.step({ ...race, lane: 2 }); // switched lanes
    c.step({ ...race, draft: 0.2 }); // sat on a wheel
    c.learn('boost');
    c.learn('drink');
    expect(run(c, { ...race, energyPct: 65 }, 60)).toEqual([]);
    const again = new Coach(mem);
    again.newRace();
    expect(run(again, { ...race, energyPct: 65 }, 60)).toEqual([]);
  });

  it('shows a tip in at most a few races, and nothing outside the race', () => {
    const c = new Coach(memory());
    const seen = [];
    for (let r = 0; r < COACH.maxRaces + 2; r++) {
      c.newRace();
      seen.push(...run(c, race, COACH.startS + COACH.gapS * 3).filter((t) => t === TIPS.lane));
    }
    expect(seen).toHaveLength(COACH.maxRaces);
    expect(run(c, { ...race, racing: false }, 60)).toEqual([]);
  });

  it('keeps every tip short enough for a toast', () => {
    for (const t of Object.values(TIPS)) expect(t.length).toBeLessThanOrEqual(31);
  });
});
