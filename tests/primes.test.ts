import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { CRIT, CritRace, Phase } from '../server/crit.mjs';
import { CritCore } from '../server/crit-session.mjs';
import { MsgType, decode, encode, type NetMessage } from '../server/protocol.mjs';
import { Rooms } from '../server/rooms.mjs';
import { PRIMES, primesOf } from '../server/rules/primes.mjs';
import { trackOf } from '../server/tracks.mjs';
import { JERSEYS, primeLines } from '../src/host/panel';
import { PrimeTally } from '../src/host/primes';

const at = (pairs: [number, number][]) => new Map(pairs);

describe('primes', () => {
  it('a sprint across the line mid-race; a climb at the top in the second-to-last lap, only where it climbs', () => {
    const circuit = primesOf(trackOf(4)!, 3);
    expect(circuit[0]).toEqual({ type: 'sprint', m: 1600 });
    expect(circuit[1]!.type).toBe('climb');
    expect(circuit[1]!.m).toBeGreaterThan(1600);
    expect(circuit[1]!.m).toBeLessThan(3200);
    // the top: higher than 50 m either side
    const top = circuit[1]!.m - 1600;
    const lake = primesOf(trackOf(5)!, 4);
    expect(lake).toEqual([{ type: 'sprint', m: 2400 }]);
    expect(primesOf(trackOf(7)!, 3).map((p) => p.type)).toEqual(['sprint', 'climb']);
    expect(top).toBeGreaterThan(0);
  });

  it('the first three across score 5, 3, 1; the leader is named', () => {
    const race = new CritRace({ seed: 1, laps: 3 });
    for (const id of [1, 2, 3, 4]) race.join(id, { name: `R${id}` });
    let t = 0;
    race.tick((t += CRIT.warmupS), at([]));
    race.tick((t += CRIT.countdownS), at([]));
    expect(race.phase).toBe(Phase.RACE);
    const ev = race.tick((t += 1), at([[1, 1610], [2, 1605], [3, 1601], [4, 1599]]));
    const primes = ev.filter((e) => e.kind === 'prime');
    expect(primes.map((e) => e.kind === 'prime' && [e.type, e.id, e.points])).toEqual([['sprint', 1, 5], ['sprint', 2, 3], ['sprint', 3, 1]]);
    race.tick((t += 1), at([[4, 1700]]));
    expect(race.riders.get(4)!.sprint).toBe(0);
    expect(race.primeLeader('sprint')).toEqual({ id: 1, points: 5 });
    expect(race.primeLeader('climb')).toBeNull();
    expect(PRIMES.points).toEqual([5, 3, 1]);
  });

  // twelve whole races: slow on a busy machine
  it('sprinters win the sprint and climbers the climb more often than the others', { timeout: 120_000 }, () => {
    const wins = { sprint: new Map<string, number>(), climb: new Map<string, number>() };
    for (let seed = 1; seed <= 12; seed++) {
      const core = new CritCore({ seed, track: 4 });
      core.join(0, 'YOU');
      core.refill(1);
      // you sit on the line; the bots race
      for (let i = 0; i < 20 * 60 * 5 && core.race.phase !== Phase.RESULT; i++) {
        const { events } = core.step(0.2, new Map([[0, 0]]));
        for (const e of events) {
          if (e.kind === 'prime' && e.place === 1) {
            const type = core.bots.list.find((b) => b.id === e.id)?.type ?? '?';
            wins[e.type].set(type, (wins[e.type].get(type) ?? 0) + 1);
          }
        }
      }
    }
    const share = (m: Map<string, number>, ...types: string[]) => types.reduce((s, t) => s + (m.get(t) ?? 0), 0) / [...m.values()].reduce((s, n) => s + n, 0);
    // 2 of 7 bots are fast finishers, 1 of 7 a climber
    expect(share(wins.sprint, 'sprinter', 'puncheur')).toBeGreaterThan(0.5);
    expect(share(wins.climb, 'climber', 'puncheur')).toBeGreaterThan(0.4);
  });
});

describe('prime tally', () => {
  it('adds up points; ties go to who scored first; jerseys are labelled', () => {
    const t = new PrimeTally();
    expect(t.leaders()).toEqual({ sprint: null, climb: null });
    t.add('sprint', 3, 5);
    t.add('sprint', 0, 3);
    t.add('sprint', 0, 2);
    t.add('climb', 0, 1);
    expect(t.leaders()).toEqual({ sprint: [3, 5], climb: [0, 1] });
    expect(primeLines(t.leaders(), 0, (id) => `r${id}`, JERSEYS)).toEqual(['green: r3 5', '*dots: you 1']);
  });
});

describe('primes in rooms', () => {
  class FakeConn extends EventEmitter {
    got: NetMessage[] = [];
    send(b: Uint8Array) { this.got.push(decode(b)!); }
    close() { this.emit('close'); }
    say(m: NetMessage) { this.emit('message', encode(m)); }
  }

  it('go to everybody as PRIME', () => {
    expect(decode(encode({ type: MsgType.PRIME, prime: 'climb', id: 3, place: 2, points: 3 }))).toEqual({ type: MsgType.PRIME, prime: 'climb', id: 3, place: 2, points: 3 });
    let now = 0;
    const rooms = new Rooms({ now: () => now });
    const anna = new FakeConn();
    rooms.attach(anna);
    anna.say({ type: MsgType.JOIN, code: 'PRMZZ', route: 4, jersey: 0, public: false, name: 'ANNA' });
    const phase = () => (anna.got.filter((m) => m.type === MsgType.RACE).at(-1) as { race: number[] } | undefined)?.race[0];
    let m = 0;
    for (let i = 0; i < 5 * 120 && !anna.got.some((x) => x.type === MsgType.PRIME && x.id === 1 && x.prime === 'sprint'); i++) {
      now += 200;
      if (phase() === Phase.RACE) m += 30; // Anna is very fast
      anna.say({ type: MsgType.STATE, state: { distanceM: m, speedKmh: 40, powerW: 300, heartRate: 150, cadenceRpm: 90, wattsPerKg: 4, flags: 0 } });
      rooms.tick();
    }
    expect(anna.got.find((x) => x.type === MsgType.PRIME && x.id === 1 && x.prime === 'sprint')).toEqual({ type: MsgType.PRIME, prime: 'sprint', id: 1, place: 1, points: 5 });
  });
});
