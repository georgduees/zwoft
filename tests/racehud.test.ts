import { describe, expect, it } from 'vitest';
import { RaceHud, hudBlocks, hudPayload } from '../src/host/racehud';

describe('race HUD text', () => {
  it('shows the warm-up and start countdown, then place, lap and kit', () => {
    expect(hudBlocks([1, 230, 0, 2, 0, 8, 0, 0], null, null)[0]).toEqual(['=warm-up', '730m']);
    expect(hudBlocks([2, 3, 0, 2, 0, 8, 0, 0], null, null)[0]).toEqual(['=start', '73s']);
    expect(hudBlocks([3, 0, 1, 2, 4, 8, 0, 0], [80, 2, 0, 0], null)[0]).toEqual(['9p4/8', '7lap 1/2', '=2 btl']);
    // cup jerseys you hold: a line in the first one's colour
    expect(hudBlocks([3, 0, 1, 2, 4, 8, 0, 0], [80, 2, 0, 0], null, 12, {}, null, false, null, 1 | 8)[0]).toEqual(['9p4/8 12pt', '7lap 1/2', '=2 btl', ':yellow white']);
  });

  it('lists effects in their colours and picks the chip: item, else boost (a third of the energy)', () => {
    const [, fx, chip] = hudBlocks([3, 0, 1, 2, 1, 8, 2, 0b1001], [80, 2, 0, 0], null);
    expect(fx).toEqual(['9turbo!', ';draft!']);
    expect(chip).toEqual(['9tacks x']);
    expect(hudBlocks([3, 0, 1, 2, 1, 8, 0, 0], [34, 2, 0, 0], null)[2]).toEqual([';boost x']);
    expect(hudBlocks([3, 0, 1, 2, 1, 8, 0, 0], [33, 2, 0, 0], null)[2]).toEqual([]);
  });

  it('encodes blocks with | and lines with newline, sending only changes', () => {
    expect(hudPayload([['9a', '7b'], [], ['9c']])).toEqual([57, 97, 10, 55, 98, 124, 124, 57, 99]);
    const hud = new RaceHud();
    expect(hud.see('energy', [100, 2, 2, 0])).toBeNull();
    expect(hud.see('race', [3, 0, 1, 2, 1, 8, 0, 0])).not.toBeNull();
    expect(hud.see('race', [3, 0, 1, 2, 1, 8, 0, 0])).toBeNull();
    hud.reset();
    expect(hud.see('pull', [0, 0])).toBeNull();
  });

  it('shows cup points beside the place and a shrinking time-left bar for timed effects', () => {
    expect(hudBlocks([3, 0, 1, 2, 3, 8, 0, 0], null, null, 14)[0]![0]).toBe('9p3/8 14pt');
    expect(hudBlocks([3, 0, 1, 2, 3, 8, 0, 1], null, null, null, { 0: 1 })[1]).toEqual(['9turbo! =====']);
    let t = 0;
    const hud = new RaceHud(() => t);
    hud.see('race', [3, 0, 1, 2, 1, 8, 0, 1]);
    t = 4000; // turbo lasts 5 s: 1 s left
    const p = hud.see('tick')!;
    expect(String.fromCharCode(...p)).toContain('turbo! =|');
  });

  it('names the energy bar (who tows on your wheel), prompts pump or tube, and warns of tacks on your lane', () => {
    const b = hudBlocks([3, 0, 1, 2, 1, 8, 0, 0], [80, 1, 1, 1], [30, 2], null, {}, [40, 1, 0], true);
    expect(b[1]![0]).toBe('8tacks! <>');
    expect(b[3]).toEqual(['8pump x 40%']);
    expect(b[4]).toEqual(['8tow2']);
    expect(hudBlocks([3, 0, 1, 2, 1, 8, 0, 0], [80, 1, 0, 0], [0, 0])[4]).toEqual([':energy']);
    expect(hudBlocks([3, 0, 1, 2, 1, 8, 0, 0], null, null, null, {}, [255, 1, 2])[3]).toEqual([';food! x']);
    const hud = new RaceHud(() => 0);
    hud.see('race', [3, 0, 1, 2, 1, 8, 0, 0]);
    hud.me = { m: 100, lane: 1 };
    const tacks = (m: number, lane: number) => [1, m & 0xff, (m >> 8) | (lane << 6)];
    expect(String.fromCharCode(...hud.see('tacks', tacks(120, 1))!)).toContain('tacks!');
    expect(String.fromCharCode(...hud.see('tacks', tacks(120, 2))!)).not.toContain('tacks!');
  });
});
