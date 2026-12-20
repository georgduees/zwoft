import { describe, expect, it } from 'vitest';
import { Phase } from '../server/crit.mjs';
import { RUBBER, draftFactor, stepSpeed } from '../server/crit-bots.mjs';
import { CritCore } from '../server/crit-session.mjs';
import { gradeAt } from '../server/tracks.mjs';

/** You at fixed watts against seven bots on the circuit: share of the race (before the
 * last 500 m) with no bot within 30 m, your place, and whether the bots' watts stayed theirs. */
function race(seed: number, skill: string, watts: number, rubber = true) {
  const core = new CritCore({ seed, skill, rubber, track: 4, once: true });
  core.join(0, 'YOU');
  core.refill(1);
  const dt = 0.2;
  let m = 0;
  let v = 0;
  let n = 0;
  let alone = 0;
  let maxBotW = 0;
  let bandAtFinish = 1;
  for (let i = 0; i < 20 * 60 * 5; i++) {
    const race = core.race;
    if (race.phase === Phase.COUNTDOWN) { m = 0; v = 0; }
    if (race.phase === Phase.RACE && race.riders.get(0)!.finished === null) {
      const gaps = core.bots.list.map((b) => b.m - m);
      v = stepSpeed(v, watts, gradeAt(race.track, m), draftFactor(gaps, gaps.map(() => 1)), dt);
      m += v * dt;
      if (m < race.laps * race.lapM - RUBBER.finalM) {
        n++;
        if (!gaps.some((g) => Math.abs(g) <= 30)) alone++;
      } else for (const b of core.bots.list) if (race.laps * race.lapM - b.m < RUBBER.finalM - 20 && (b.band ?? 1) !== 1) bandAtFinish = b.band ?? 1;
      for (const b of core.bots.list) if (core.bots.t >= b.goAt) maxBotW = Math.max(maxBotW, b.powerW / b.ftpW);
    }
    const { result } = core.step(dt, new Map([[0, m]]));
    if (result) return { place: result.indexOf(0) + 1, alone: alone / n, maxBotW, bandAtFinish };
  }
  throw new Error('no result');
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const runs = (skill: string, watts: number, rubber = true) => [1, 2].map((s) => race(s, skill, watts, rubber));
// whole races of seven bots: slow on a busy machine
const SLOW = { timeout: 120_000 };

describe('rubber band against bots alone', () => {
  it('keeps you with the bunch: rarely alone at 200-280 W, far less than without it', SLOW, () => {
    for (const w of [200, 280]) {
      const on = runs('NORMAL', w);
      expect(mean(on.map((r) => r.alone))).toBeLessThan(0.15);
    }
    expect(mean(runs('NORMAL', 160).map((r) => r.alone))).toBeLessThan(mean(runs('NORMAL', 160, false).map((r) => r.alone)) - 0.25);
  });

  it('by BOT LEVEL: EASY waits for the weak, HARD chases the strong down', SLOW, () => {
    expect(mean(runs('EASY', 160).map((r) => r.alone))).toBeLessThan(0.3);
    const hard = runs('HARD', 340);
    expect(mean(hard.map((r) => r.alone))).toBeLessThan(0.15);
    expect(mean(hard.map((r) => r.place))).toBeGreaterThan(1.5); // no free win
    expect(mean(runs('EASY', 340).map((r) => r.place))).toBe(1); // easy: you can still ride away
  });

  it('moves the bots, not their watts; off in the last 500 m', SLOW, () => {
    for (const r of runs('EASY', 160)) {
      expect(r.maxBotW).toBeLessThan(2); // only their own sprint and attacks
      expect(r.bandAtFinish).toBe(1);
    }
  });
});
