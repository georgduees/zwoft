import { describe, expect, it } from 'vitest';
import { circuitGrade } from '../server/crit-bots.mjs';
import type { Peer } from '../src/net/room-client';
import { ROUTES, along, gradeAt, routeOf } from '../src/net/routes';
import { botLabel, coursePoint, phaseLine, standings } from '../src/watch/view';

const peer = (id: number, name: string, distanceM: number, speedKmh = 36): Peer => ({
  id, name, jersey: id % 7, at: 0, state: { distanceM, speedKmh, powerW: 250, heartRate: 0, cadenceRpm: 90, wattsPerKg: 3.3, flags: 0 },
});
const dist = (p: Peer) => p.state?.distanceM ?? null;

describe('spectator view', () => {
  it('knows the routes as the cart does', () => {
    expect(routeOf(4)?.name).toBe('CRIT CIRCUIT');
    for (let m = 0; m < 1600; m += 37) expect(gradeAt(ROUTES[3]!, m)).toBeCloseTo(circuitGrade(m), 10);
    expect(along(ROUTES[3]!, 1600 + 400)).toBeCloseTo(0.25);
  });

  it('orders a group ride by distance with gaps to the leader', () => {
    const rows = standings([peer(1, 'ANNA', 500), peer(2, 'BEN', 800), peer(3, 'CARL', 620)], dist, null, 0);
    expect(rows.map((r) => r.name)).toEqual(['BEN', 'CARL', 'ANNA']);
    expect(rows.map((r) => r.gapM)).toEqual([0, 180, 300]);
    expect(rows[0]!.lap).toBe(0);
  });

  it('follows the referee in a crit: finishers first, laps, bots marked', () => {
    const rows = standings([peer(1, 'ANNA', 4900), peer(200, 'MOSS', 4700), peer(2, 'BEN', 4850)], dist, [200, 1, 2], 3);
    expect(rows.map((r) => r.name)).toEqual(['MOSS', 'ANNA', 'BEN']);
    expect(rows.map((r) => r.bot)).toEqual([true, false, false]);
    expect(rows.map((r) => r.finished)).toEqual([false, true, true]);
    expect(rows.map((r) => r.lap)).toEqual([3, 3, 3]);
    expect(rows[0]!.gapM).toBe(0); // the gap counts from the first rider still racing
  });

  it('names bots by their rider type', () => {
    expect(botLabel('BOLT')).toBe('sprinter');
    expect(botLabel('pixie')).toBe('climber');
    expect(botLabel('NOBODY')).toBe('bot');
  });

  it('writes the phase line', () => {
    expect(phaseLine(null)).toBe('');
    expect(phaseLine([1, 12, 1, 3, 0, 8, 0, 0])).toBe('WARM-UP 12 s');
    expect(phaseLine([2, 3, 1, 3, 0, 8, 0, 0])).toBe('COUNTDOWN 3');
    expect(phaseLine([3, 0, 2, 3, 0, 8, 0, 0])).toBe('LAP 2/3');
    expect(phaseLine([4, 9, 3, 3, 0, 8, 0, 0])).toBe('RESULT');
  });

  it('puts riders on the course picture', () => {
    const r = ROUTES[3]!;
    expect(coursePoint(r, 0, 320, 96).x).toBe(0);
    expect(coursePoint(r, 800, 320, 96).x).toBeCloseTo(159.5);
    for (let m = 0; m < 1600; m += 50) {
      const { y } = coursePoint(r, m, 320, 96);
      expect(y).toBeGreaterThan(20);
      expect(y).toBeLessThan(96);
    }
  });
});
