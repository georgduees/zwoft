// The ride dashboard as a shareable portrait image (1080x1350, Instagram
// 4:5): drawn on a 216x270 grid (5 px per pixel) like the share card. A
// live frame from the game is the hero picture; without one the elevation
// profile takes its place. Then the key numbers, training load, the zone
// coloured power chart, best efforts and time in zones.

import type { Ride } from '../record/ride';
import { drawText, textWidth, type FillRect } from './pixel-font';
import { ZONE_COLORS, zoneOf } from './share-image';
import { rideStats } from './stats';

export const DASHBOARD_W = 1080;
export const DASHBOARD_H = 1350;
const GW = 216;
const GH = 270;
const PX = DASHBOARD_W / GW;

const C = { bg: '#111d35', card: '#1d2b53', txt: '#fff1e8', sub: '#83769c', acc: '#ff6c24', red: '#ff004d', hill: '#008751', sky: '#29adff' };

/** An RGBA frame from the game (ImageData-like). */
export interface Frame {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface DashboardOptions {
  ftpW?: number;
  title?: string;
  link?: string;
  frame?: Frame;
}

export const clock = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(sec).padStart(2, '0')}`;
};

const hex = (d: Uint8ClampedArray, i: number) =>
  `#${((1 << 24) | ((d[i] as number) << 16) | ((d[i + 1] as number) << 8) | (d[i + 2] as number)).toString(16).slice(1)}`;

export function drawDashboard(fillRect: FillRect, ride: Ride, options: DashboardOptions = {}): void {
  const st = rideStats(ride, options.ftpW);
  const { title = ride.title || 'INDOOR RIDE', link = 'ZWOFT.STARTLIST.EU', frame } = options;
  const fill: FillRect = (x, y, w, h, color) => fillRect(x * PX, y * PX, w * PX, h * PX, color);
  const text = (t: string, x: number, y: number, scale: number, color: string) => drawText(fill, t, x, y, scale, color);
  const right = (t: string, x: number, y: number, scale: number, color: string) => text(t, x - textWidth(t, scale), y, scale, color);
  const card = (x: number, y: number, w: number, h: number) => {
    fill(x + 1, y + 1, w, h, '#000000');
    fill(x, y, w, h, C.card);
  };
  const date = new Date(ride.startedAt);
  const s = ride.samples;

  fill(0, 0, GW, GH, C.bg);
  // header
  fill(0, 0, GW, 22, C.card);
  fill(0, 22, GW, 1, C.acc);
  text('ZWOFT', 6, 4, 3, C.acc);
  right(`${date.getDate()}.${date.getMonth() + 1}.${date.getFullYear()}`, GW - 6, 5, 1, C.sub);
  right(link, GW - 6, 13, 1, C.acc);
  text(title.slice(0, 26), 6, 27, 2, C.txt);

  // hero: game frame (128x128 grid pixels) or elevation profile
  const hx = 6;
  const hy = 41;
  const hs = 128;
  card(hx, hy, hs, hs);
  if (frame && frame.width && frame.height) {
    // nearest neighbour onto 128x128 grid pixels, horizontal runs as one rect
    for (let y = 0; y < hs; y++) {
      const sy = Math.floor((y * frame.height) / hs);
      let runStart = 0;
      let runColor = '';
      for (let x = 0; x <= hs; x++) {
        const color = x < hs ? hex(frame.data, (sy * frame.width + Math.floor((x * frame.width) / hs)) * 4) : '';
        if (color !== runColor) {
          if (runColor) fill(hx + runStart, hy + y, x - runStart, 1, runColor);
          runStart = x;
          runColor = color;
        }
      }
    }
  } else {
    fill(hx, hy, hs, hs, '#1d2b53');
    const alts = s.map((x) => x.altitudeM);
    const lo = Math.min(...alts, 0);
    const hi = Math.max(...alts, lo + 10);
    for (let x = 0; x < hs - 8 && s.length; x++) {
      const a = alts[Math.floor((x / (hs - 8)) * s.length)] as number;
      const h = 12 + Math.round(((a - lo) / (hi - lo)) * 80);
      fill(hx + 4 + x, hy + hs - 4 - h, 1, h, C.hill);
    }
    text('ELEVATION', hx + 4, hy + 4, 1, C.sub);
  }

  // key numbers beside the hero
  const keys: [string, string][] = [
    ['TIME', clock(st.durationS)],
    ['DISTANCE', `${(st.distanceM / 1000).toFixed(1)}KM`],
    ['AVG POWER', `${Math.round(st.avgPowerW)}W`],
    ['NORM POWER', `${Math.round(st.normalizedPowerW)}W`],
  ];
  keys.forEach(([label, value], i) => {
    const y = hy + i * 33;
    card(140, y, 70, 29);
    text(label, 144, y + 4, 1, C.sub);
    text(value, 144, y + 13, 2, C.txt);
  });

  // training load row
  const load: [string, string][] = [
    ['TSS', `${Math.round(st.tss)}`],
    ['IF', st.intensityFactor.toFixed(2)],
    ['W/KG', st.wattsPerKg.toFixed(1)],
    ['ELEV', `${Math.round(st.elevationGainM)}M`],
  ];
  load.forEach(([label, value], i) => {
    const x = 6 + i * 52;
    card(x, 174, 48, 23);
    text(label, x + 4, 177, 1, C.sub);
    text(value, x + 4, 184, 2, C.txt);
  });

  // power chart with heart rate line and FTP mark
  const cx = 6;
  const cy = 202;
  const cw = 204;
  const ch = 32;
  card(cx, cy, cw, ch);
  const bars = cw - 8;
  const top = Math.max(st.ftpW * 1.5, st.maxPowerW, 1);
  const hrs = s.map((x) => x.heartRate).filter((h) => h > 0);
  const hrLo = Math.min(...hrs, 200) - 5;
  const hrHi = Math.max(...hrs, 0) + 5;
  const base = cy + ch - 3;
  const span = ch - 6;
  for (let i = 0; i < bars && s.length; i++) {
    const from = Math.floor((i / bars) * s.length);
    const to = Math.max(from + 1, Math.floor(((i + 1) / bars) * s.length));
    const slice = s.slice(from, to);
    const watts = slice.reduce((a, x) => a + x.powerW, 0) / slice.length;
    const h = Math.round(Math.min(watts / top, 1) * span);
    if (h > 0) fill(cx + 4 + i, base - h, 1, h, ZONE_COLORS[zoneOf(watts / st.ftpW)] as string);
    const hr = slice.reduce((a, x) => a + x.heartRate, 0) / slice.length;
    if (hr > 0 && hrHi > hrLo) fill(cx + 4 + i, base - Math.round(((hr - hrLo) / (hrHi - hrLo)) * span), 1, 1, C.red);
  }
  const ftpY = base - Math.round((st.ftpW / top) * span);
  for (let x = cx + 4; x < cx + cw - 4; x += 3) fill(x, ftpY, 1, 1, C.txt);
  text('POWER', cx + 4, cy + 3, 1, C.sub);
  if (st.avgHeartRate) right(`HR ${Math.round(st.avgHeartRate)}/${st.maxHeartRate}`, cx + cw - 4, cy + 3, 1, C.red);

  // best efforts (left) and time in zones (right)
  card(6, 239, 100, 27);
  text('BEST', 10, 242, 1, C.sub);
  const label = (sec: number) => (sec < 60 ? `${sec}S` : `${sec / 60}M`);
  st.bestEfforts.forEach((b, i) => {
    const x = 10 + (i % 2) * 48;
    const y = 249 + Math.floor(i / 2) * 8;
    text(label(b.seconds), x, y, 1, C.sub);
    text(`${Math.round(b.watts)}W`, x + 16, y, 1, C.txt);
  });
  card(110, 239, 100, 27);
  text('ZONES', 114, 242, 1, C.sub);
  const most = Math.max(...st.zoneSeconds, 1);
  st.zoneSeconds.forEach((sec, z) => {
    const x = 114 + z * 16;
    const h = Math.round((sec / most) * 12);
    if (h) fill(x, 261 - h, 12, h, ZONE_COLORS[z] as string);
    fill(x, 261, 12, 1, C.sub);
  });
}
