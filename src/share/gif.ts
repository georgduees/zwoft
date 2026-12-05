// Minimal animated GIF (GIF89a) encoder for the ride time-lapse: one global
// palette (the game uses at most 32 colours), LZW compressed frames, endless
// loop. Own code after the GIF89a specification.

import type { Frame } from './dashboard';

const PALETTE_MAX = 256;

function lzw(indices: Uint8Array, minCodeSize: number): number[] {
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  const out: number[] = [];
  let bits = 0;
  let acc = 0;
  let size = minCodeSize + 1;
  const emit = (code: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(acc & 0xff);
      acc >>>= 8;
      bits -= 8;
    }
  };
  let dict = new Map<number, number>();
  let next = end + 1;
  emit(clear);
  let prefix = indices[0] as number;
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i] as number;
    const key = prefix * 4096 + k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > 1 << size && size < 12) size++;
    } else {
      emit(clear);
      dict = new Map();
      next = end + 1;
      size = minCodeSize + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(end);
  if (bits > 0) out.push(acc & 0xff);
  return out;
}

/** Encodes RGBA frames (all the size of the first) as a looping GIF. */
export function encodeGif(frames: Frame[], delayMs = 200, scale = 1): Uint8Array {
  const first = frames[0];
  if (!first) throw new Error('no frames');
  const w = first.width * scale;
  const h = first.height * scale;
  const colors = new Map<number, number>();
  const indexed = frames.map((f) => {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sx = Math.min(Math.floor(x / scale), f.width - 1);
        const sy = Math.min(Math.floor(y / scale), f.height - 1);
        const i = (sy * f.width + sx) * 4;
        const rgb = ((f.data[i] as number) << 16) | ((f.data[i + 1] as number) << 8) | (f.data[i + 2] as number);
        let idx = colors.get(rgb);
        if (idx === undefined) {
          idx = colors.size < PALETTE_MAX ? colors.size : 0;
          if (colors.size < PALETTE_MAX) colors.set(rgb, idx);
        }
        out[y * w + x] = idx;
      }
    }
    return out;
  });
  const bitsNeeded = Math.max(1, Math.ceil(Math.log2(Math.max(colors.size, 2))));
  const tableSize = 1 << bitsNeeded;
  const bytes: number[] = [];
  const u16 = (v: number) => bytes.push(v & 0xff, (v >> 8) & 0xff);
  bytes.push(...[...'GIF89a'].map((c) => c.charCodeAt(0)));
  u16(w);
  u16(h);
  bytes.push(0x80 | 0x70 | (bitsNeeded - 1), 0, 0);
  const table = new Array<number>(tableSize * 3).fill(0);
  for (const [rgb, i] of colors) table.splice(i * 3, 3, (rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff);
  bytes.push(...table);
  // NETSCAPE2.0 loop forever
  bytes.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  const minCode = Math.max(2, bitsNeeded);
  for (const pixels of indexed) {
    bytes.push(0x21, 0xf9, 4, 0);
    u16(Math.round(delayMs / 10));
    bytes.push(0, 0);
    bytes.push(0x2c);
    u16(0); u16(0); u16(w); u16(h);
    bytes.push(0, minCode);
    const data = lzw(pixels, minCode);
    for (let i = 0; i < data.length; i += 255) {
      const chunk = data.slice(i, i + 255);
      bytes.push(chunk.length, ...chunk);
    }
    bytes.push(0);
  }
  bytes.push(0x3b);
  return Uint8Array.from(bytes);
}
