import { describe, expect, it } from 'vitest';
import { Phase } from '../server/crit.mjs';
import { CUP, CUPS, Cup, effortBand, effortPoints } from '../server/cup.mjs';
import { CritCore } from '../server/crit-session.mjs';
import { Badge, badgesOf } from '../src/host/primes';
import { jerseyLines } from '../src/host/panel';
import { gradeAt, trackOf } from '../server/tracks.mjs';
import { C2H, CartId, CritAction, GPIO_SIZE, H2C, PIN, Scene } from '../src/bridge/layout';
import { readU16, writeU16 } from '../src/bridge/live';
import { Mailbox, type Message } from '../src/bridge/mailbox';
import { ME } from '../src/host/crit';
import { ENERGY } from '../src/host/energy';
import { Host } from '../src/host/host';

const ME_ = ME;
/** a finishing order with you at `place` among bots 1..7 */
const order = (place: number) => {
  const bots = [1, 2, 3, 4, 5, 6, 7];
  return [...bots.slice(0, place - 1), ME_, ...bots.slice(place - 1)];
};

describe('cup', () => {
  it('races the crit tracks in order and adds up the points', () => {
    const cup = new Cup({ me: ME_ });
    expect(cup.track).toBe(CUPS[1]!.tracks[0]);
    expect(cup.races).toBe(4);
    let s = cup.score(order(1));
    expect(s.points.get(ME_)).toBe(CUP.points[0]);
    expect(cup.track).toBe(CUPS[1]!.tracks[1]);
    cup.score(order(2));
    cup.score(order(3));
    s = cup.score(order(1));
    expect(s.over).toBe(true);
    expect(cup.over).toBe(true);
    // 10 + 8 + 6 + 10 = 34; bot 1 won twice behind you: 8 + 10 + 10 + 8 = 36
    expect(cup.points.get(ME_)).toBe(34);
    expect(cup.standings()[0]).toEqual([1, 36]);
    expect(cup.placeOf(ME_)).toBe(2);
  });

  it('no lives: any place scores and the cup goes on to the end', () => {
    const cup = new Cup({ me: ME_ });
    for (const p of [8, 7, 8]) expect(cup.score(order(p))).toMatchObject({ retry: false, over: false });
    expect(cup.score(order(6)).over).toBe(true);
    expect(cup.points.get(ME_)).toBe(1 + 2 + 1 + 3);
  });

  it('three cups: circuit, climb, stage, circuit; harder from cup to cup, races of about 5 minutes', () => {
    const steepest = (n: number) => {
      const t = trackOf(n)!;
      return Math.max(...Array.from({ length: t.km * 200 }, (_, i) => Math.abs(gradeAt(t, i * 5))));
    };
    const caps = [4.5, 7, 9.5];
    CUPS.forEach((cup, i) => {
      expect(cup.tracks).toHaveLength(4);
      for (const n of cup.tracks) {
        const t = trackOf(n)!;
        expect(t.crit, t.name).toBeDefined();
        expect(steepest(n), t.name).toBeLessThanOrEqual(caps[i]!);
        // about 5 minutes: 2-3.2 km at 30 km/h, a climb (rising, one lap) 1-1.6 km
        const climb = (t.u ?? 0) >= 1;
        expect(t.km * t.crit!.laps, t.name).toBeGreaterThanOrEqual(climb ? 1 : 2);
        expect(t.km * t.crit!.laps, t.name).toBeLessThanOrEqual(climb ? 1.6 : 3.2);
      }
      // circuit, climb (finish on top), stage (one lap, start and finish apart), circuit
      const [first, climb, stage, final] = cup.tracks.map((n) => trackOf(n)!);
      expect([first!.crit!.laps, final!.crit!.laps].every((l) => l > 1)).toBe(true);
      expect(climb!.crit!.laps).toBe(1);
      expect(climb!.u).toBeGreaterThanOrEqual(1);
      expect(stage!.crit!.laps).toBe(1);
      expect(stage!.u ?? 0).toBeLessThan(1);
    });
    // every track in exactly one cup
    expect(new Set(CUPS.flatMap((c) => c.tracks)).size).toBe(12);
  });

  it('breaks ties by the last race', () => {
    const cup = new Cup({ me: null, tracks: [4, 5] });
    cup.score([1, 2]);
    cup.score([2, 1]);
    expect(cup.standings()).toEqual([[2, 18], [1, 18]]);
  });
});

describe('cup on the host', () => {
  // whole races on the host: slow on a busy machine
  it('rides race after race on the next track, shows result and standings, ends the ride', { timeout: 120_000 }, () => {
    const gpio = new Array<number>(GPIO_SIZE).fill(0);
    let now = 0;
    const host = new Host(gpio, undefined, { now: () => now });
    const cart = new Mailbox(gpio, PIN.C2H, PIN.H2C);
    host.start();
    const got: Message[] = [];
    let m = 0;
    let phase = 0;
    const frames = (n: number, ms = 100) => {
      for (let i = 0; i < n; i++) {
        now += ms;
        for (const msg of cart.poll()) {
          got.push(msg);
          if (msg.type === H2C.RACE) phase = msg.payload[0]!;
        }
        // (the cup's flow, not ENERGY: 400 W would crack you, so the tank stays full)
        host.energy.w = ENERGY.wPrimeJ;
        host.tick(now);
        m = phase === Phase.COUNTDOWN ? 0 : m + (readU16(gpio, PIN.RIDE_SPEED) / 100 / 3.6) * ms / 1000;
        const raw = Math.round((m / 1000) * 65536);
        for (let k = 0; k < 4; k++) gpio[PIN.DISTANCE + k] = (raw >>> (8 * k)) & 0xff;
      }
    };
    const tracks = () => got.filter((g) => g.type === H2C.TRACK).map((g) => g.payload[0]);
    const panel = () => String.fromCharCode(...(got.filter((g) => g.type === H2C.PANEL).at(-1)!.payload.slice(1))).split('\n');
    cart.send(C2H.HELLO, [CartId.RACE]);
    cart.send(C2H.PROFILE, [75, 78, 8, 50, 50, 0, 1]);
    cart.send(C2H.CRIT, [CritAction.CUP, 0, 0, 0, 0]); // EASY class, the flat cup
    gpio[PIN.SCENE] = Scene.RIDING;
    writeU16(gpio, PIN.RIDER_POWER, 400); // strong: on the podium
    frames(30);
    expect(host.crit.cup).not.toBeNull();
    expect(tracks()).toEqual([CUPS[0]!.tracks[0]]);
    expect(host.crit.race!.trackNo).toBe(CUPS[0]!.tracks[0]);
    // race 1: on to the result, which stays (no new warm-up)
    for (let s = 0; s < 20 * 60 && phase !== Phase.RESULT; s++) frames(10);
    expect(phase).toBe(Phase.RESULT);
    const result = panel();
    expect(result[0]).toBe('race 1/4');
    // your points explained: total, then place, help and effort; the total is your line's
    const [total, parts, effort] = result.slice(1, 4);
    expect(parts).toMatch(/^place\+\d+ help\+\d$/);
    expect(effort).toMatch(/^effort\+\d (<70%|\d+%\+)$/);
    const sum = [...`${parts} ${effort}`.matchAll(/\+(\d+)/g)].reduce((a, m) => a + Number(m[1]), 0);
    expect(total).toBe(`*you +${sum} points`);
    expect(result.find((l) => / you /.test(l))).toContain(`+${sum}`);
    expect(result.find((l) => / you /.test(l))).toMatch(/^\*\d\. you \+\d+$/);
    frames(CUP.resultS * 10 + 5);
    expect(panel()[0]).toMatch(/^cup 1\/4/);
    expect(phase).toBe(Phase.RESULT);
    frames(CUP.standingsS * 10);
    // race 2 on the next track: warm up again
    expect(tracks()).toEqual([CUPS[0]!.tracks[0], CUPS[0]!.tracks[1]]);
    expect(host.crit.race!.trackNo).toBe(CUPS[0]!.tracks[1]);
    frames(30);
    expect(phase).toBe(Phase.WARMUP);
    // the rest of the cup: three more races
    for (let r = 0; r < 3; r++) {
      for (let s = 0; s < 20 * 60 && phase !== Phase.RESULT; s++) frames(10);
      frames((CUP.resultS + CUP.standingsS) * 10 + 5);
      phase = host.crit.race?.phase ?? phase;
    }
    expect(tracks().at(-1)).toBe(0);
    expect(host.crit.active).toBe(false);
    expect(got.filter((g) => g.type === H2C.PANEL).some((g) => /you win the cup|cup: p\d/.test(String.fromCharCode(...g.payload.slice(1))))).toBe(true);
    // the standings name the jersey holders: the cup's sprint points (every track has a sprint)
    expect(got.filter((g) => g.type === H2C.PANEL).some((g) => /\n\*?green: \w+ \d+/.test(String.fromCharCode(...g.payload.slice(1))))).toBe(true);
  });
});

describe('mixed cup points', () => {
  it('adds help and effort to the place, so the last can outscore a passive third', () => {
    const cup = new Cup({ me: ME_ });
    const bonus = new Map([[ME_, { help: 3, effort: 3 }], [3, { help: 0, effort: 0 }]]);
    const s = cup.score(order(8), bonus);
    expect(s.points.get(ME_)).toBe(CUP.points[7]! + 6);
    expect(s.points.get(3)).toBe(CUP.points[2]);
    expect(effortPoints(1)).toBe(3);
    expect(effortPoints(0.86)).toBe(2);
    expect(effortPoints(0.5)).toBe(0);
    expect([0, 1, 2, 3].map(effortBand)).toEqual(['<70%', '70%+', '85%+', '95%+']);
  });

  it('the race core counts tubes and pushes (capped) and the effort over the race', () => {
    const core = new CritCore({ track: CUPS[0]!.tracks[0] });
    core.join(0, 'YOU');
    (core.race as unknown as { phase: number }).phase = Phase.RACE;
    core.count([{ kind: 'throw', id: 0, to: 5, hit: true }, { kind: 'push', id: 0, to: 5 }, { kind: 'throw', id: 0, to: 6, hit: false }] as never);
    for (let i = 0; i < 60; i++) core.effort(0, 0.9, 1);
    expect(core.bonus().get(0)).toMatchObject({ help: 3, effort: 2 });
    expect(core.bonus().get(0)!.share).toBeGreaterThan(0.85);
  });
});

describe('cup jerseys', () => {
  it('count race wins and the best mean effort (white)', () => {
    const cup = new Cup({ me: null, tracks: [5, 17, 16, 10] });
    cup.score([1, 2, 3], new Map([[1, { help: 0, effort: 2, share: 0.8 }], [2, { help: 0, effort: 3, share: 1.0 }]]));
    cup.score([2, 1, 3], new Map([[1, { help: 0, effort: 2, share: 0.9 }], [2, { help: 0, effort: 2, share: 0.9 }]]));
    cup.score([2, 3, 1]);
    expect([...cup.wins]).toEqual([[1, 1], [2, 2]]);
    expect(cup.white()).toEqual([2, 95]);
  });

  it('give each leader a badge: yellow, green, dots, white', () => {
    const b = badgesOf([[7, 30], [8, 20]], { sprint: [8, 10], climb: [7, 6] }, [9, 92]);
    expect(b.get(7)).toBe(Badge.YELLOW | Badge.DOTS);
    expect(b.get(8)).toBe(Badge.GREEN);
    expect(b.get(9)).toBe(Badge.WHITE);
    expect(badgesOf([], { sprint: null, climb: null }, null).size).toBe(0);
  });

  it('list the jerseys under the standings, the wins at the end', () => {
    const name = (id: number) => ['', 'bolt', 'fern'][id]!;
    expect(jerseyLines([[0, 24], [1, 20]], { sprint: [1, 13], climb: null }, [0, 92], null, 0, name)).toEqual(['*yellow: you 24', 'green: bolt 13', '*white: you 92%']);
    expect(jerseyLines([[2, 30]], { sprint: null, climb: [2, 8] }, null, new Map([[1, 1], [2, 2]]), 0, name)).toEqual(['yellow: fern 30', 'dots: fern 8', 'wins: fern 2']);
  });
});
