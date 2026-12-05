import { describe, expect, it } from 'vitest';
import { encodeGif } from '../src/share/gif';

/** Small GIF decoder for the test: returns the palette indices per frame. */
function decode(b: Uint8Array) {
  expect(String.fromCharCode(...b.slice(0, 6))).toBe('GIF89a');
  const w = b[6]! | (b[7]! << 8);
  const h = b[8]! | (b[9]! << 8);
  let p = 13 + 3 * (1 << ((b[10]! & 7) + 1));
  const palette = b.slice(13, p);
  const frames: number[][] = [];
  while (b[p] !== 0x3b) {
    if (b[p] === 0x21) { p += 2; while (b[p]) p += b[p]! + 1; p++; continue; }
    expect(b[p]).toBe(0x2c);
    p += 10;
    const min = b[p++]!;
    const data: number[] = [];
    while (b[p]) { data.push(...b.slice(p + 1, p + 1 + b[p]!)); p += b[p]! + 1; }
    p++;
    const clear = 1 << min;
    let size = min + 1; let bit = 0; let dict: number[][] = []; let prev: number[] | null = null;
    const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = []; dict[clear + 1] = []; size = min + 1; prev = null; };
    reset();
    const out: number[] = [];
    for (;;) {
      let code = 0;
      for (let i = 0; i < size; i++, bit++) code |= ((data[bit >> 3]! >> (bit & 7)) & 1) << i;
      if (code === clear) { reset(); continue; }
      if (code === clear + 1) break;
      const entry: number[] = dict[code] ?? [...prev!, prev![0]!];
      out.push(...entry);
      if (prev) dict.push([...prev, entry[0]!]);
      prev = entry;
      if (dict.length === 1 << size && size < 12) size++;
    }
    frames.push(out);
  }
  return { w, h, palette, frames };
}

const frame = (fn: (x: number, y: number) => [number, number, number]) => {
  const data = new Uint8ClampedArray(64 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) data.set([...fn(x, y), 255], (y * 64 + x) * 4);
  return { width: 64, height: 64, data };
};

describe('gif encoder', () => {
  it('round-trips frames through a decoder', () => {
    const colors: [number, number, number][] = [[0, 0, 0], [255, 0, 77], [41, 173, 255], [0, 228, 54], [255, 241, 232]];
    const a = frame((x, y) => colors[(x * 7 + y * 3) % 5]!);
    const b = frame((x, y) => colors[(x ^ y) % 5]!);
    const gif = decode(encodeGif([a, b], 250));
    expect(gif.w).toBe(64);
    expect(gif.frames).toHaveLength(2);
    [a, b].forEach((f, n) => {
      gif.frames[n]!.forEach((idx, i) => {
        expect([...gif.palette.slice(idx * 3, idx * 3 + 3)]).toEqual([...f.data.slice(i * 4, i * 4 + 3)]);
      });
    });
  });

  it('scales up and handles long noisy frames (dictionary resets)', () => {
    let seed = 1;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 16;
    const noisy = frame(() => [rnd() * 16, rnd() * 16, 0]);
    const gif = decode(encodeGif([noisy], 100, 2));
    expect(gif.w).toBe(128);
    expect(gif.frames[0]).toHaveLength(128 * 128);
  });
});
