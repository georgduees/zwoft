import { describe, expect, it } from 'vitest';
import { muxMp4, videoPlan } from '../src/share/mp4';

/** top-level and nested boxes: type -> [offset, size] (first of each type) */
function boxes(b: Uint8Array, from = 0, to = b.length, out = new Map<string, [number, number]>()) {
  const view = new DataView(b.buffer, b.byteOffset);
  for (let at = from; at + 8 <= to;) {
    const size = view.getUint32(at);
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    if (!out.has(type)) out.set(type, [at, size]);
    if (['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf'].includes(type)) boxes(b, at + 8, at + size, out);
    at += size;
  }
  return out;
}

describe('MP4 muxer', () => {
  const avcC = Uint8Array.of(1, 0x64, 0, 0x28, 0xff, 0xe0, 0); // a stub record
  const samples = [
    { data: Uint8Array.of(0, 0, 0, 2, 0x65, 1), key: true },
    { data: Uint8Array.of(0, 0, 0, 1, 0x41), key: false },
    { data: Uint8Array.of(0, 0, 0, 1, 0x41), key: false },
  ];
  const file = muxMp4({ width: 1024, height: 1024, avcC, timescale: 25000, frameTicks: 1000 }, samples);
  const b = boxes(file);
  const view = new DataView(file.buffer);

  it('writes ftyp, moov before mdat (fast start), and the sample table', () => {
    expect([...b.keys()].slice(0, 3)).toEqual(['ftyp', 'moov', 'mvhd']);
    expect(b.get('moov')![0]).toBeLessThan(b.get('mdat')![0]);
    for (const t of ['tkhd', 'mdhd', 'hdlr', 'vmhd', 'stsd', 'stts', 'stss', 'stsc', 'stsz', 'stco']) expect(b.has(t), t).toBe(true);
    expect(b.get('ftyp')![0] + b.get('ftyp')![1]).toBe(b.get('moov')![0]);
    expect(b.get('mdat')![0] + b.get('mdat')![1]).toBe(file.length);
  });

  it('points the chunk offset at the samples and sizes every sample', () => {
    const [stco] = b.get('stco')!;
    const offset = view.getUint32(stco + 16);
    expect(offset).toBe(b.get('mdat')![0] + 8);
    expect([...file.subarray(offset, offset + 6)]).toEqual([0, 0, 0, 2, 0x65, 1]);
    const [stsz] = b.get('stsz')!;
    expect(view.getUint32(stsz + 16)).toBe(3);
    expect([0, 1, 2].map((i) => view.getUint32(stsz + 20 + i * 4))).toEqual([6, 5, 5]);
  });

  it('marks the key frames and the duration', () => {
    const [stss] = b.get('stss')!;
    expect(view.getUint32(stss + 12)).toBe(1);
    expect(view.getUint32(stss + 16)).toBe(1);
    const [mdhd] = b.get('mdhd')!;
    expect(view.getUint32(mdhd + 20)).toBe(25000);
    expect(view.getUint32(mdhd + 24)).toBe(3000);
    const [stsd, size] = b.get('stsd')!;
    expect(String.fromCharCode(...file.subarray(stsd + 20, stsd + 24))).toBe('avc1');
    expect([...file.subarray(stsd + size - avcC.length, stsd + size)]).toEqual([...avcC]);
  });
});

describe('video plan', () => {
  it('shows each picture a quarter second while it fits 29 s', () => {
    expect(videoPlan(40, 25)).toEqual({ every: 1, repeat: 6 });
  });
  it('shortens the pictures, then skips some, to stay under 29 s', () => {
    expect(videoPlan(300, 25)).toEqual({ every: 1, repeat: 2 });
    const many = videoPlan(2000, 25);
    expect(Math.ceil(2000 / many.every) * many.repeat).toBeLessThanOrEqual(29 * 25);
  });
});
