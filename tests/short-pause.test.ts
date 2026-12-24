import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAUSE_BIT, PauseButtonTap, TAP_MS, tapPauseKeys } from '../src/host/short-pause';

const key = (type: string, code: string) => {
  const e = new Event(type, { cancelable: true });
  for (const [name, value] of Object.entries({ code, key: code, keyCode: 13, which: 13 })) Object.defineProperty(e, name, { value });
  return e;
};

describe('a held pause key', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('reaches the player as one tap, key repeats included', () => {
    const win = new EventTarget();
    const doc = new EventTarget();
    tapPauseKeys(win, doc);
    const ups: string[] = [];
    const downs: string[] = [];
    doc.addEventListener('keyup', (e) => ups.push((e as KeyboardEvent).code));
    win.addEventListener('keydown', (e) => downs.push((e as KeyboardEvent).code));
    win.dispatchEvent(key('keydown', 'Enter'));
    vi.advanceTimersByTime(TAP_MS - 1);
    expect(ups).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(ups).toEqual(['Enter']);
    win.dispatchEvent(key('keydown', 'Enter'));
    vi.advanceTimersByTime(1000);
    expect(downs).toEqual(['Enter']);
    expect(ups).toEqual(['Enter']);
    // letting go elsewhere (the window lost the focus) counts as a release
    win.dispatchEvent(new Event('blur'));
    win.dispatchEvent(key('keydown', 'Enter'));
    expect(downs).toEqual(['Enter', 'Enter']);
  });

  it('is cut in the hidden textarea of the player, not in the text fields of the page', () => {
    for (const [id, taps] of [['codo_textarea', 1], ['zw-name', 0]] as const) {
      const win = Object.assign(new EventTarget(), { tagName: 'TEXTAREA', id });
      const doc = new EventTarget();
      tapPauseKeys(win, doc);
      const ups = vi.fn();
      doc.addEventListener('keyup', ups);
      win.dispatchEvent(key('keydown', 'Enter'));
      vi.advanceTimersByTime(1000);
      expect(ups).toHaveBeenCalledTimes(taps);
    }
  });

  it('leaves other keys alone', () => {
    const win = new EventTarget();
    const doc = new EventTarget();
    tapPauseKeys(win, doc);
    const ups = vi.fn();
    doc.addEventListener('keyup', ups);
    win.dispatchEvent(key('keydown', 'KeyX'));
    vi.advanceTimersByTime(1000);
    expect(ups).not.toHaveBeenCalled();
  });
});

describe('a held pause button', () => {
  it('is masked after a tap, other buttons stay, and works again once released', () => {
    const tap = new PauseButtonTap();
    const seen: number[] = [];
    // a gamepad: written anew every frame
    for (let t = 0; t <= 1000; t += 50) {
      const buttons = [PAUSE_BIT | 1];
      tap.apply(buttons, t);
      seen.push(buttons[0]!);
    }
    expect(seen.filter((b) => b & PAUSE_BIT)).toHaveLength(TAP_MS / 50);
    expect(seen.every((b) => b & 1)).toBe(true);
    for (let t = 1050; t <= 1600; t += 50) tap.apply([0], t);
    const again = [PAUSE_BIT];
    tap.apply(again, 1650);
    expect(again[0]).toBe(PAUSE_BIT);
  });
});
