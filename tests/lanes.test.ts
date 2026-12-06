import { describe, expect, it } from 'vitest';
import { laneWeight, tackOf, tackWire } from '../server/rules/lanes.mjs';
import { laneFlags, laneOfFlags, StateFlag } from '../server/protocol.mjs';
import { cartLane, slotJersey, PIN } from '../src/bridge/layout';
import { draftFactor as botDraft } from '../server/crit-bots.mjs';
import { draftFactor as hostDraft } from '../src/physics/draft';
import { CritCore } from '../server/crit-session.mjs';

describe('lanes on the wire', () => {
  it('packs tacks, state flags and rider slots', () => {
    expect(tackOf(tackWire({ m: 1234.4, lane: 2 }))).toEqual({ m: 1234, lane: 2 });
    for (const lane of [0, 1, 2]) expect(laneOfFlags(laneFlags(lane) | StateFlag.PAUSED)).toBe(lane);
    expect(laneOfFlags(0)).toBeUndefined();
    expect(slotJersey(5, 2)).toBe(5 | (3 << 6));
    expect(slotJersey(5)).toBe(5);
    const gpio = new Array(128).fill(0);
    expect(cartLane(gpio)).toBeUndefined();
    gpio[PIN.LANE] = 1;
    expect(cartLane(gpio)).toBe(0);
  });

  it('weighs slipstream the same in the browser and on the server', () => {
    expect(laneWeight(1, 1)).toBe(1);
    expect(laneWeight(0, 1)).toBe(0.5);
    expect(laneWeight(0, 2)).toBe(0);
    expect(laneWeight(undefined, 2)).toBe(1);
    const gaps = [1, 3, 8];
    const w = [0.5, 1, 0];
    expect(botDraft(gaps, w)).toBeCloseTo(hostDraft(gaps, w), 10);
  });
});

describe('bots and lanes', () => {
  /** How many bots in the middle lane run over tacks there, 30 m ahead (20 races). */
  function hits(skill: string): number {
    let n = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const core = new CritCore({ seed, skill, field: 7 });
      core.join(1, 'YOU');
      core.refill(1);
      const race = core.race;
      race.start();
      // one behind the other, 40 m apart, so each meets the tacks alone
      core.bots.list.forEach((b, i) => {
        b.m = 100 - i * 40;
        b.v = 10;
        Object.assign(race.riders.get(b.id)!, { m: b.m, lane: 1, laneFrom: 1 });
      });
      const lay = () => race.hazards.push({ m: 145, lane: 1, by: 1, until: Infinity, gone: false });
      lay();
      for (let i = 0; i < 200; i++) {
        const { events } = core.step(0.2, new Map([[1, 0]]));
        n += events.filter((e) => e.kind === 'hit').length;
        if (!race.hazards.length) lay(); // again for the next bot
      }
    }
    return n;
  }

  it('skilled bots dodge tacks on their lane more often', () => {
    const easy = hits('EASY');
    expect(hits('HARD')).toBeLessThan(easy * 0.5);
    expect(easy).toBeGreaterThan(0);
  });
});
