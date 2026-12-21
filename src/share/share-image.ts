// The share card after a ride, Strava-style but pixel art: 1080x1080 drawn
// on a 216x216 grid (5 px per pixel) with the Zwoft palette – big stats, a
// zone-coloured power chart with the heart rate line, date and link.

import { summarize, type Ride } from '../record/ride';
import { drawText, textWidth, type FillRect } from './pixel-font';

export const SHARE_SIZE = 1080;
const GRID = 216;
const PX = SHARE_SIZE / GRID;

const C = {
  bg: '#111d35', card: '#1d2b53', txt: '#fff1e8', sub: '#83769c', acc: '#ff6c24', red: '#ff004d',
};
/** zone colours as in the cart: recovery … anaerobic */
export const ZONE_COLORS = ['#c2c3c7', '#29adff', '#00b543', '#f3ef7d', '#ff6c24', '#ff004d'];

/** Power zone 0..5 for a power / FTP ratio (same limits as the cart). */
export function zoneOf(ratio: number): number {
  return ratio < 0.55 ? 0 : ratio < 0.76 ? 1 : ratio < 0.91 ? 2 : ratio < 1.06 ? 3 : ratio < 1.21 ? 4 : 5;
}

const clock = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const mm = String(m).padStart(h ? 2 : 1, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
};

export interface ShareOptions {
  ftpW: number;
  title?: string;
  link?: string;
  locale?: string;
}

/** Draws the card through `fill` (canvas fillRect in the browser, a fake in tests). */
export function drawShareImage(fillRect: FillRect, ride: Ride, { ftpW, title = 'INDOOR RIDE', link = 'ZWOFT.STARTLIST.EU' }: ShareOptions): void {
  // grid units -> image pixels
  const fill: FillRect = (x, y, w, h, color) => fillRect(x * PX, y * PX, w * PX, h * PX, color);
  const text = (t: string, x: number, y: number, scale: number, color: string) => drawText(fill, t, x, y, scale, color);
  const right = (t: string, x: number, y: number, scale: number, color: string) => text(t, x - textWidth(t, scale), y, scale, color);
  const card = (x: number, y: number, w: number, h: number) => {
    fill(x + 1, y + 1, w, h, '#000000');
    fill(x, y, w, h, C.card);
  };
  const sum = summarize(ride);
  const date = new Date(ride.startedAt);
  const day = `${date.getDate()}.${date.getMonth() + 1}.${date.getFullYear()}`;

  fill(0, 0, GRID, GRID, C.bg);
  // header
  fill(0, 0, GRID, 24, C.card);
  fill(0, 24, GRID, 1, C.acc);
  text('ZWOFT', 6, 5, 3, C.acc);
  right(day, GRID - 6, 10, 1, C.sub);
  text(title.slice(0, 26), 6, 31, 2, C.txt);

  // stats
  const stats: [string, string][] = [
    ['DISTANCE', `${(sum.distanceM / 1000).toFixed(1)}KM`],
    ['TIME', clock(sum.durationS)],
    ['AVG POWER', `${Math.round(sum.avgPowerW)}W`],
    ['ELEVATION', `${Math.round(sum.elevationGainM)}M`],
  ];
  stats.forEach(([label, value], i) => {
    const x = 6 + (i % 2) * 105;
    const y = 46 + Math.floor(i / 2) * 42;
    card(x, y, 99, 37);
    text(label, x + 5, y + 5, 1, C.sub);
    text(value, x + 5, y + 15, 3, C.txt);
  });

  // power chart (zone colours) + heart rate line
  const cx = 6;
  const cy = 134;
  const cw = 204;
  const ch = 52;
  card(cx, cy, cw, ch + 10);
  text('POWER', cx + 4, cy + 3, 1, C.sub);
  if (sum.avgHeartRate) right('HR', cx + cw - 4, cy + 3, 1, C.red);
  const s = ride.samples;
  const bars = cw - 8;
  const top = Math.max(ftpW * 1.5, sum.maxPowerW, 1);
  const hrs = s.map((x) => x.heartRate).filter((h) => h > 0);
  const hrLo = Math.min(...hrs, 200) - 5;
  const hrHi = Math.max(...hrs, 0) + 5;
  const base = cy + 10 + ch - 2;
  for (let i = 0; i < bars && s.length; i++) {
    const from = Math.floor((i / bars) * s.length);
    const to = Math.max(from + 1, Math.floor(((i + 1) / bars) * s.length));
    const slice = s.slice(from, to);
    const watts = slice.reduce((a, x) => a + x.powerW, 0) / slice.length;
    const h = Math.round(Math.min(watts / top, 1) * (ch - 4));
    if (h > 0) fill(cx + 4 + i, base - h, 1, h, ZONE_COLORS[zoneOf(watts / ftpW)] as string);
    const hr = slice.reduce((a, x) => a + x.heartRate, 0) / slice.length;
    if (hr > 0 && hrHi > hrLo) fill(cx + 4 + i, base - Math.round(((hr - hrLo) / (hrHi - hrLo)) * (ch - 4)), 1, 1, C.red);
  }
  // FTP line
  const ftpY = base - Math.round((ftpW / top) * (ch - 4));
  for (let x = cx + 4; x < cx + cw - 4; x += 3) fill(x, ftpY, 1, 1, C.txt);

  // footer
  const extra = [`MAX ${Math.round(sum.maxPowerW)}W`, sum.avgHeartRate ? `HR ${Math.round(sum.avgHeartRate)}` : '', `${Math.round(sum.energyKj)}KJ`]
    .filter(Boolean).join('  ');
  text(extra, 6, 203, 1, C.sub);
  right(link, GRID - 6, 203, 1, C.acc);
}
