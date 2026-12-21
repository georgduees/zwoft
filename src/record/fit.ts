// Minimal FIT activity encoder (Garmin's binary format, preferred by
// Garmin Connect; Strava, TrainingPeaks and intervals.icu read it too).
// Writes file_id, timer events, one record per sample, a lap per ride lap (CRIT: warm-up, race laps,
// after the finish), one session
// (cycling / virtual activity) and the activity message. Own code after the
// public FIT protocol description; tested against Garmin's decoder.

import { lapSlices, summarize, summarizeSamples, type Ride, type RideSummary } from './ride';

/** FIT time is seconds since 1989-12-31 00:00 UTC. */
const FIT_EPOCH_S = 631065600;
const fitTime = (ms: number) => Math.round(ms / 1000) - FIT_EPOCH_S;

const enum Base { ENUM = 0x00, UINT8 = 0x02, UINT16 = 0x84, UINT32 = 0x86, UINT32Z = 0x8c }
const SIZE: Record<Base, number> = { [Base.ENUM]: 1, [Base.UINT8]: 1, [Base.UINT16]: 2, [Base.UINT32]: 4, [Base.UINT32Z]: 4 };
const INVALID: Record<Base, number> = { [Base.ENUM]: 0xff, [Base.UINT8]: 0xff, [Base.UINT16]: 0xffff, [Base.UINT32]: 0xffffffff, [Base.UINT32Z]: 0 };

type Field = [num: number, base: Base];
interface MessageType { local: number; global: number; fields: Field[] }

const MSG = {
  fileId: { local: 0, global: 0, fields: [[0, Base.ENUM], [1, Base.UINT16], [2, Base.UINT16], [3, Base.UINT32Z], [4, Base.UINT32]] },
  event: { local: 1, global: 21, fields: [[253, Base.UINT32], [0, Base.ENUM], [1, Base.ENUM]] },
  record: {
    local: 2, global: 20,
    fields: [[253, Base.UINT32], [2, Base.UINT16], [3, Base.UINT8], [4, Base.UINT8], [5, Base.UINT32], [6, Base.UINT16], [7, Base.UINT16]],
  },
  lap: {
    local: 3, global: 19,
    fields: [[253, Base.UINT32], [2, Base.UINT32], [7, Base.UINT32], [8, Base.UINT32], [9, Base.UINT32], [11, Base.UINT16],
      [15, Base.UINT8], [19, Base.UINT16], [20, Base.UINT16], [0, Base.ENUM], [1, Base.ENUM], [25, Base.ENUM],
      // max heart rate, avg and max cadence, total ascent (m)
      [16, Base.UINT8], [17, Base.UINT8], [18, Base.UINT8], [21, Base.UINT16]],
  },
  session: {
    local: 4, global: 18,
    fields: [[253, Base.UINT32], [2, Base.UINT32], [7, Base.UINT32], [8, Base.UINT32], [9, Base.UINT32], [11, Base.UINT16],
      [16, Base.UINT8], [20, Base.UINT16], [21, Base.UINT16], [5, Base.ENUM], [6, Base.ENUM], [0, Base.ENUM], [1, Base.ENUM],
      [25, Base.UINT16], [26, Base.UINT16],
      // max heart rate, avg and max cadence, total ascent (m): Strava takes the ascent from here on rides without GPS
      [17, Base.UINT8], [18, Base.UINT8], [19, Base.UINT8], [22, Base.UINT16]],
  },
  activity: {
    local: 5, global: 34,
    fields: [[253, Base.UINT32], [0, Base.UINT32], [1, Base.UINT16], [2, Base.ENUM], [3, Base.ENUM], [4, Base.ENUM], [5, Base.UINT32]],
  },
} satisfies Record<string, MessageType>;

const EVENT = { TIMER: 0, LAP: 9, SESSION: 8, ACTIVITY: 26 };
const EVENT_TYPE = { START: 0, STOP: 1, STOP_ALL: 4 };
const SPORT_CYCLING = 2;
const SUB_SPORT_VIRTUAL = 58;
const MANUFACTURER_DEVELOPMENT = 255;
/** a gap longer than this between samples is a pause */
const PAUSE_GAP_MS = 1500;

const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
  0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];

export function fitCrc(bytes: Uint8Array, crc = 0): number {
  for (const byte of bytes) {
    let tmp = CRC_TABLE[crc & 0xf] as number;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ (CRC_TABLE[byte & 0xf] as number);
    tmp = CRC_TABLE[crc & 0xf] as number;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ (CRC_TABLE[(byte >> 4) & 0xf] as number);
  }
  return crc;
}

class Writer {
  private bytes: number[] = [];
  private defined = new Set<number>();

  write(type: MessageType, values: (number | undefined)[]): void {
    if (!this.defined.has(type.local)) {
      this.defined.add(type.local);
      this.bytes.push(0x40 | type.local, 0, 0, type.global & 0xff, type.global >> 8, type.fields.length);
      for (const [num, base] of type.fields) this.bytes.push(num, SIZE[base], base);
    }
    this.bytes.push(type.local);
    type.fields.forEach(([, base], i) => {
      const raw = values[i];
      const max = base === Base.UINT32Z ? 0xffffffff : INVALID[base] - 1;
      const v = raw === undefined || !Number.isFinite(raw) ? INVALID[base] : Math.min(Math.max(Math.round(raw), 0), max);
      for (let b = 0; b < SIZE[base]; b++) this.bytes.push((v / 2 ** (8 * b)) & 0xff);
    });
  }

  file(): Uint8Array {
    const data = Uint8Array.from(this.bytes);
    const header = new Uint8Array(14);
    const view = new DataView(header.buffer);
    view.setUint8(0, 14);
    view.setUint8(1, 0x20); // protocol 2.0
    view.setUint16(2, 2132, true); // profile 21.32
    view.setUint32(4, data.length, true);
    header.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
    view.setUint16(12, fitCrc(header.subarray(0, 12)), true);
    const out = new Uint8Array(14 + data.length + 2);
    out.set(header);
    out.set(data, 14);
    const crc = fitCrc(out.subarray(0, 14 + data.length));
    out[out.length - 2] = crc & 0xff;
    out[out.length - 1] = crc >> 8;
    return out;
  }
}

/** max heart rate, avg and max cadence, total ascent: the tail of LAP and SESSION */
const extras = (x: RideSummary) => [x.maxHeartRate || undefined, Math.round(x.avgCadence) || undefined, x.maxCadence || undefined, Math.round(x.elevationGainM)];

export function toFit(ride: Ride): Uint8Array {
  const w = new Writer();
  const s = ride.samples;
  const sum = summarize(ride);
  const start = fitTime(ride.startedAt);
  const end = fitTime(s.at(-1)?.t ?? ride.startedAt);
  const timerS = sum.durationS;
  const elapsedS = Math.max(end - start, timerS);
  const nonZero = (v: number) => (v > 0 ? v : undefined);

  w.write(MSG.fileId, [4 /* activity */, MANUFACTURER_DEVELOPMENT, 0, ride.startedAt % 0xffffffff || 1, start]);
  w.write(MSG.event, [start, EVENT.TIMER, EVENT_TYPE.START]);
  s.forEach((x, i) => {
    const prev = s[i - 1];
    if (prev && x.t - prev.t > PAUSE_GAP_MS) {
      w.write(MSG.event, [fitTime(prev.t), EVENT.TIMER, EVENT_TYPE.STOP_ALL]);
      w.write(MSG.event, [fitTime(x.t), EVENT.TIMER, EVENT_TYPE.START]);
    }
    w.write(MSG.record, [
      fitTime(x.t),
      (x.altitudeM + 500) * 5,
      nonZero(x.heartRate),
      x.cadenceRpm,
      x.distanceM * 100,
      (x.speedKmh / 3.6) * 1000,
      x.powerW,
    ]);
  });
  w.write(MSG.event, [end, EVENT.TIMER, EVENT_TYPE.STOP_ALL]);
  const totals = [start, elapsedS * 1000, timerS * 1000, sum.distanceM * 100, sum.energyKj];
  const laps = lapSlices(ride);
  let lapStartM = 0;
  laps.forEach((lap, i) => {
    const one = laps.length === 1;
    const ls = one ? sum : summarizeSamples(lap, lapStartM);
    const lapStart = one ? start : fitTime(lap[0]?.t ?? ride.startedAt);
    const lapEnd = one || i === laps.length - 1 ? end : fitTime(laps[i + 1]?.[0]?.t ?? ride.startedAt);
    const lapTotals = one ? totals : [lapStart, Math.max(lapEnd - lapStart, ls.durationS) * 1000, ls.durationS * 1000, ls.distanceM * 100, ls.energyKj];
    w.write(MSG.lap, [lapEnd, ...lapTotals, nonZero(Math.round(ls.avgHeartRate)), ls.avgPowerW, ls.maxPowerW,
      EVENT.LAP, EVENT_TYPE.STOP, SPORT_CYCLING, ...extras(ls)]);
    lapStartM = lap.at(-1)?.distanceM ?? lapStartM;
  });
  w.write(MSG.session, [end, ...totals, nonZero(Math.round(sum.avgHeartRate)), sum.avgPowerW, sum.maxPowerW,
    SPORT_CYCLING, SUB_SPORT_VIRTUAL, EVENT.SESSION, EVENT_TYPE.STOP, 0, laps.length, ...extras(sum)]);
  const offsetS = -new Date(ride.startedAt).getTimezoneOffset() * 60;
  w.write(MSG.activity, [end, timerS * 1000, 1, 0 /* manual */, EVENT.ACTIVITY, EVENT_TYPE.STOP, end + offsetS]);
  return w.file();
}

export function fitFileName(ride: Ride): string {
  return `zwoft-${new Date(ride.startedAt).toISOString().slice(0, 16).replace(/[T:]/g, '-')}.fit`;
}
