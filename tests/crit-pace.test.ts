import { describe, expect, it } from 'vitest';
import { Phase } from '../server/crit.mjs';
import { GPIO_SIZE } from '../src/bridge/layout';
import { CritSession, PACE } from '../src/host/crit';

const session = () => {
  const s = new CritSession(new Array(GPIO_SIZE).fill(0), { send: () => {} }, () => {}, () => 1);
  s.start(true, false, 'NORMAL', 0);
  (s.race as unknown as { phase: number }).phase = Phase.RACE;
  return s;
};
const ride = (s: CritSession, rpe: number, seconds: number) => { for (let i = 0; i < seconds; i++) s.effort(rpe); };

describe('bots by your effort', () => {
  it('ease off while you suffer, within the floor', () => {
    const s = session();
    ride(s, 9, PACE.everyS * 2);
    expect(s.bots!.pace).toBeCloseTo(1 - 2 * PACE.step);
    ride(s, 9, PACE.everyS * 100);
    expect(s.bots!.pace).toBe(PACE.min);
  });

  it('press on when it is easy, and stay put at RPE 5-8', () => {
    const s = session();
    ride(s, 3, PACE.everyS * 100);
    expect(s.bots!.pace).toBe(PACE.max);
    const t = session();
    ride(t, 7, PACE.everyS * 10);
    expect(t.bots!.pace).toBe(1);
  });

  it('only counts in the race', () => {
    const s = session();
    (s.race as unknown as { phase: number }).phase = Phase.WARMUP;
    ride(s, 10, PACE.everyS * 10);
    expect(s.bots!.pace).toBe(1);
  });

  it('?short=1 races one lap', () => {
    const s = new CritSession(new Array(GPIO_SIZE).fill(0), { send: () => {} }, () => {}, () => 1);
    s.short = true;
    s.start(true, false, 'NORMAL', 0);
    expect(s.race!.laps).toBe(1);
  });
});
