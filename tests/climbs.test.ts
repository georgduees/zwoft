import { describe, expect, it } from 'vitest';
import { trackOf } from '../server/tracks.mjs';
import { CUPS } from '../server/cup.mjs';
import { CLIMB, ClimbCaller, climbsOf } from '../src/host/climbs';

describe('climb messages', () => {
  it('finds the climbs of the hill cup, none on the flat cup\'s circuits, the summit finish of a climb race', () => {
    for (const n of CUPS[2]!.tracks) {
      const c = climbsOf(trackOf(n)!);
      expect(c.length).toBeGreaterThan(0);
      for (const x of c) {
        expect(x.toM - x.fromM).toBeGreaterThanOrEqual(CLIMB.minM);
        expect(x.pct).toBeGreaterThanOrEqual(CLIMB.minPct - 1);
      }
    }
    for (const n of CUPS[0]!.tracks) if (trackOf(n)!.crit!.laps > 1) expect(climbsOf(trackOf(n)!)).toEqual([]);
    // the climb race of the hill cup: one climb to the line on top
    const sky = trackOf(CUPS[2]!.tracks[1]!)!;
    expect(climbsOf(sky)).toEqual([{ fromM: 0, toM: sky.km * 1000, pct: 7 }]);
  });

  it('calls a climb once before it, then its top, again next lap', () => {
    const n = CUPS[2]!.tracks[0]!;
    const t = trackOf(n)!;
    const [c] = climbsOf(t);
    const caller = new ClimbCaller();
    const said: string[] = [];
    for (let lap = 0; lap < 2; lap++) {
      for (let m = 1; m < t.km * 1000; m += 5) {
        const s = caller.at(n, lap * t.km * 1000 + m);
        if (s) said.push(s);
      }
    }
    expect(said[0]).toMatch(new RegExp(`^climb in \\d+m: \\d+m ${c!.pct}%$`));
    expect(said).toContain('top! well climbed');
    expect(said.filter((s) => s.startsWith('climb')).length).toBe(2 * climbsOf(t).length);
    for (const s of said) expect(s.length).toBeLessThanOrEqual(31);
  });
});
