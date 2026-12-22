import { describe, expect, it } from 'vitest';
import { PANEL_W, cupPointsLines, cupResultLines, cupStandingsLines, fit, panelPayload, primeLines, resultLines } from '../src/host/panel';

const long = (id: number) => (id === 7 ? 'ALEXANDRA-MARIA' : `R${id}`);
const shown = (l: string) => l.replace(/^\*/, '');

describe('panels', () => {
  it('cut long names so every line fits the tile', () => {
    expect(fit(false, '1. ', 'ANNA')).toBe('1. ANNA');
    expect(fit(true, '3. ', 'ALEXANDRA-MARIA', ' 10')).toBe('*3. ALEXANDR. 10');
    const lines = [
      ...resultLines([7, 1], 1, long),
      ...cupResultLines(['race 1/4', ...cupPointsLines(10, 3, 3, '95%+')], [7, 1], 1, long, () => 10),
      ...cupStandingsLines('cup 1/4', [[7, 30], [1, 28]], 1, long),
      ...primeLines({ sprint: [7, 13], climb: [1, 5] }, 1, long, { sprint: 'green', climb: 'dots' }),
    ];
    for (const l of lines) expect(shown(l).length).toBeLessThanOrEqual(PANEL_W);
    expect(lines).toContain('*2. you +10');
    expect(cupPointsLines(6, 2, 0, '<70%')).toEqual(['*you +8 points', 'place+6 help+2', 'effort+0 <70%']);
  });

  it('keep you in a long result, last if you placed further back', () => {
    const ids = Array.from({ length: 20 }, (_, i) => i + 1);
    const lines = resultLines(ids, 18, long, 14);
    expect(lines).toHaveLength(14);
    expect(lines[13]).toBe('*18. you');
    expect(resultLines(ids, 2, long, 14)[1]).toBe('*2. you');
  });

  it('move up or cut a panel too tall for the screen', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}. R${i}`);
    expect(panelPayload(lines(10))[0]).toBe(42); // 42 + 4 + 60 fits
    expect(panelPayload(lines(13))[0]).toBe(42); // 42 + 4 + 78 = 124: fits
    expect(panelPayload(lines(14))[0]).toBe(127 - 4 - 14 * 6); // moved up to 39
    const all = panelPayload(lines(18));
    expect(all[0]).toBe(27); // 16 lines fit from 27, below the top HUD row
    expect(all.filter((b) => b === 10)).toHaveLength(15); // 16 lines: 15 breaks
    expect(panelPayload([])).toEqual([]);
  });
});
