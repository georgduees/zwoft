// Minimal MP4 (ISO BMFF) muxer for one H.264 video track: the ride
// time-lapse as a video Strava takes (it does not take GIFs). Samples come
// from WebCodecs' VideoEncoder (AVC format: length-prefixed NAL units, the
// avcC record as the decoder description). One chunk, `moov` before `mdat`
// (fast start), constant frame duration. Own code after ISO/IEC 14496-12/15.

export interface Mp4Sample {
  data: Uint8Array;
  key: boolean;
}

export interface Mp4Track {
  width: number;
  height: number;
  /** AVCDecoderConfigurationRecord (VideoEncoder's decoderConfig.description) */
  avcC: Uint8Array;
  /** ticks per second, and ticks per frame */
  timescale: number;
  frameTicks: number;
}

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u16 = (v: number) => [(v >>> 8) & 255, v & 255];
const zeros = (n: number) => new Array<number>(n).fill(0);
/** unity transform matrix */
const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].flatMap(u32);

function box(type: string, ...parts: (number[] | Uint8Array)[]): number[] {
  const body = parts.flatMap((p) => Array.from(p));
  return [...u32(8 + body.length), ...ascii(type), ...body];
}
/** a full box: version 0 and flags first */
const full = (type: string, flags: number, ...parts: (number[] | Uint8Array)[]) => box(type, [0, ...u32(flags).slice(1)], ...parts);

function moov(t: Mp4Track, samples: Mp4Sample[], dataOffset: number): number[] {
  const n = samples.length;
  const duration = n * t.frameTicks;
  const w = t.width;
  const h = t.height;
  const avc1 = box('avc1',
    zeros(6), u16(1), // reserved, data reference index
    zeros(16), u16(w), u16(h),
    u32(0x00480000), u32(0x00480000), zeros(4), u16(1), // 72 dpi, one frame per sample
    zeros(32), u16(0x18), u16(0xffff), // compressor name, depth, pre-defined -1
    box('avcC', t.avcC));
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
  const stbl = box('stbl',
    full('stsd', 0, u32(1), avc1),
    full('stts', 0, u32(1), u32(n), u32(t.frameTicks)),
    full('stss', 0, u32(keys.length), keys.flatMap(u32)),
    full('stsc', 0, u32(1), u32(1), u32(n), u32(1)),
    full('stsz', 0, u32(0), u32(n), samples.flatMap((s) => u32(s.data.length))),
    full('stco', 0, u32(1), u32(dataOffset)));
  const minf = box('minf',
    full('vmhd', 1, zeros(8)),
    box('dinf', full('dref', 0, u32(1), full('url ', 1))),
    stbl);
  const mdia = box('mdia',
    full('mdhd', 0, zeros(8), u32(t.timescale), u32(duration), u16(0x55c4), zeros(2)), // language "und"
    full('hdlr', 0, zeros(4), ascii('vide'), zeros(12), ascii('VideoHandler'), [0]),
    minf);
  const trak = box('trak',
    full('tkhd', 3, zeros(8), u32(1), zeros(4), u32(duration), zeros(8), zeros(4), zeros(4), MATRIX, u32(w << 16), u32(h << 16)),
    mdia);
  return box('moov',
    full('mvhd', 0, zeros(8), u32(t.timescale), u32(duration), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2)),
    trak);
}

/** The MP4 file: ftyp, moov, mdat. */
export function muxMp4(track: Mp4Track, samples: Mp4Sample[]): Uint8Array {
  if (!samples.length) throw new Error('no samples');
  const ftyp = box('ftyp', ascii('isom'), u32(0x200), ascii('isomiso2avc1mp41'));
  // moov's size does not depend on the offset's value, so measure it first
  const moovSize = moov(track, samples, 0).length;
  const head = [...ftyp, ...moov(track, samples, ftyp.length + moovSize + 8)];
  const dataSize = samples.reduce((s, x) => s + x.data.length, 0);
  const out = new Uint8Array(head.length + 8 + dataSize);
  out.set(head);
  out.set([...u32(8 + dataSize), ...ascii('mdat')], head.length);
  let at = head.length + 8;
  for (const s of samples) {
    out.set(s.data, at);
    at += s.data.length;
  }
  return out;
}

/** Strava keeps a video's first 30 s: how often each of n pictures repeats at `fps` to fit `maxS`, and which pictures to keep. */
export function videoPlan(n: number, fps: number, maxS = 29, perShotS = 0.25): { every: number; repeat: number } {
  const every = Math.max(1, Math.ceil(n / (maxS * fps)));
  const kept = Math.ceil(n / every);
  const repeat = Math.max(1, Math.min(Math.round(perShotS * fps), Math.floor((maxS * fps) / kept)));
  return { every, repeat };
}
