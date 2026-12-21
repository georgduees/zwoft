// Ride links: a ride's key numbers and the shape of its power, heart-rate
// and elevation curves packed into ~250 URL-safe characters, and the
// 1200x630 pixel-art picture drawn from them. The browser makes the link
// (src/share/ride-link.ts); zwoft-api serves /s/<data> with OpenGraph tags
// and /s/<data>.png as the preview picture, and stores nothing: the link
// is the ride. The ride page (ride.html#s=<data>) shows the same picture.

import { drawText, hasGlyph, textWidth } from './pixel-font.mjs';

export const CARD_W = 1200;
export const CARD_H = 630;
/** drawn on a 240x126 grid, 5 px per pixel */
export const CARD_GRID = { w: 240, h: 126, px: 5 };
/** points per curve */
export const CARD_POINTS = 48;
const VERSION = 1;
const TITLE_MAX = 24;

const C = {
  bg: '#111d35', card: '#1d2b53', txt: '#fff1e8', sub: '#83769c', acc: '#ff6c24', red: '#ff004d',
  hill: '#3b5a99', hr: '#ff77a8', shadow: '#000000',
};
/** zone colours as in the cart: recovery … anaerobic */
const ZONES = ['#c2c3c7', '#29adff', '#00b543', '#f3ef7d', '#ff6c24', '#ff004d'];
const zoneOf = (r) => (r < 0.55 ? 0 : r < 0.76 ? 1 : r < 0.91 ? 2 : r < 1.06 ? 3 : r < 1.21 ? 4 : 5);

/** Upper case, only what the pixel font draws, at most 24 characters. */
export function cardTitle(text) {
  return [...String(text ?? '').toUpperCase()].map((c) => (hasGlyph(c) ? c : ' ')).join('').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
}

const u = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));

/** The card as URL-safe base64 (no padding). */
export function encodeRideCard(card) {
  const title = cardTitle(card.title);
  const n = Math.min(CARD_POINTS, card.power?.length ?? 0);
  const bytes = [];
  const put = (v, size) => { for (let i = size - 1; i >= 0; i--) bytes.push((v / 2 ** (8 * i)) & 0xff); };
  put(VERSION, 1);
  put(u(card.startedAt / 60000, 2 ** 32 - 1), 4);
  put(u(card.durationS, 2 ** 24 - 1), 3);
  put(u(card.distanceM, 2 ** 24 - 1), 3);
  for (const v of [card.elevationM, card.avgW, card.maxW, card.npW, card.ftpW, card.kj, card.tss]) put(u(v, 65535), 2);
  put(u(card.avgHr, 255), 1);
  put(u(card.maxHr, 255), 1);
  put(u(card.wkg * 100, 65535), 2);
  put(title.length, 1);
  for (const c of title) put(c.charCodeAt(0), 1);
  const maxW = Math.max(1, u(card.maxW, 65535));
  const alt = (card.alt ?? []).slice(0, n);
  const lo = Math.min(...alt, 0);
  const span = Math.max(0, ...alt.map((a) => a - lo));
  put(n, 1);
  put(u(span, 65535), 2);
  for (let i = 0; i < n; i++) put(u((card.power[i] / maxW) * 255, 255), 1);
  for (let i = 0; i < n; i++) { const h = card.hr?.[i] ?? 0; put(h > 0 ? u(h - 40, 255) || 1 : 0, 1); }
  for (let i = 0; i < n; i++) put(span ? u((((alt[i] ?? lo) - lo) / span) * 255, 255) : 0, 1);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The card from a link, or null when the text is not one. */
export function decodeRideCard(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]{30,800}$/.test(text)) return null;
  let bin;
  try { bin = atob(text.replace(/-/g, '+').replace(/_/g, '/')); } catch { return null; }
  let at = 0;
  const get = (size) => {
    let v = 0;
    for (let i = 0; i < size; i++) v = v * 256 + bin.charCodeAt(at++);
    return v;
  };
  if (bin.length < 32 || get(1) !== VERSION) return null;
  const card = { startedAt: get(4) * 60000, durationS: get(3), distanceM: get(3) };
  for (const k of ['elevationM', 'avgW', 'maxW', 'npW', 'ftpW', 'kj', 'tss']) card[k] = get(2);
  card.avgHr = get(1);
  card.maxHr = get(1);
  card.wkg = get(2) / 100;
  const tl = get(1);
  if (tl > TITLE_MAX || at + tl + 3 > bin.length) return null;
  card.title = cardTitle(bin.slice(at, at + tl));
  at += tl;
  const n = get(1);
  const span = get(2);
  if (n > CARD_POINTS || at + 3 * n !== bin.length) return null;
  const maxW = Math.max(1, card.maxW);
  card.power = Array.from({ length: n }, () => (get(1) / 255) * maxW);
  card.hr = Array.from({ length: n }, () => { const h = get(1); return h ? h + 40 : 0; });
  card.alt = Array.from({ length: n }, () => (get(1) / 255) * span);
  return card;
}

/** 0:45:10 -> "45:10", 1:32:10 -> "1H32M" (fits a stat tile). */
export function cardClock(s) {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}H${String(m).padStart(2, '0')}M` : `${m}:${String(s % 60).padStart(2, '0')}`;
}
export const cardKm = (m) => (m >= 100_000 ? `${Math.round(m / 1000)}` : (m / 1000).toFixed(1));

/** One line for link previews: "52.3 km · 1H32M · 215 W". */
export function cardSummary(card) {
  return `${cardKm(card.distanceM)} km · ${cardClock(card.durationS).toLowerCase()} · ${card.avgW} W`;
}

/** Draws the card on the 240x126 grid through `fill(x, y, w, h, colour)` (grid units). */
export function drawRideCard(fill, card) {
  const { w: W, h: H } = CARD_GRID;
  const text = (t, x, y, s, c) => drawText(fill, t, x, y, s, c);
  const right = (t, x, y, s, c) => text(t, x - textWidth(t, s), y, s, c);
  const box = (x, y, w, h) => { fill(x + 1, y + 1, w, h, C.shadow); fill(x, y, w, h, C.card); };
  fill(0, 0, W, H, C.bg);

  // header: logo, date
  fill(0, 0, W, 20, C.card);
  fill(0, 20, W, 1, C.acc);
  text('ZWOFT', 5, 3, 3, C.acc);
  const d = new Date(card.startedAt);
  right(`${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}`, W - 5, 4, 1, C.txt);
  right('PIXEL INDOOR CYCLING', W - 5, 12, 1, C.sub);
  text(card.title || 'INDOOR RIDE', 5, 25, 2, C.txt);

  // the four big numbers
  const big = [
    ['DISTANCE', `${cardKm(card.distanceM)}KM`],
    ['TIME', cardClock(card.durationS)],
    ['AVG POWER', `${card.avgW}W`],
    ['ELEVATION', `${card.elevationM}M`],
  ];
  big.forEach(([label, value], i) => {
    const x = 4 + i * 59;
    box(x, 39, 55, 30);
    text(label, x + 4, 43, 1, C.sub);
    text(value, x + 4, 53, 2, i === 2 ? C.acc : C.txt);
  });

  // the smaller ones, as many as fit
  const more = [
    card.npW && `NP ${card.npW}W`,
    card.ftpW && card.npW && `IF ${(card.npW / card.ftpW).toFixed(2)}`,
    card.tss && `TSS ${card.tss}`,
    card.wkg && `${card.wkg.toFixed(1)}W/KG`,
    card.maxW && `MAX ${card.maxW}W`,
    card.avgHr && `HR ${card.avgHr}`,
    card.kj && `${card.kj}KJ`,
  ].filter(Boolean);
  let line = '';
  for (const m of more) if (textWidth(`${line}${line ? '  ' : ''}${m}`, 1) <= W - 10) line += `${line ? '  ' : ''}${m}`;
  text(line, 5, 74, 1, C.txt);

  // power by zone over the elevation profile, heart rate on top
  const cx = 4;
  const cy = 82;
  const cw = W - 9;
  const ch = 34;
  box(cx, cy, cw, ch);
  const n = card.power?.length ?? 0;
  const iw = cw - 4;
  const base = cy + ch - 2;
  const tall = ch - 11;
  const ftp = Math.max(1, card.ftpW || 250);
  const top = Math.max(ftp * 1.5, ...(card.power ?? []), 1);
  const altTop = Math.max(1, ...(card.alt ?? []));
  const hrs = (card.hr ?? []).filter((h) => h > 0);
  const hrLo = Math.min(...hrs) - 5;
  const hrHi = Math.max(...hrs) + 5;
  const colX = (i) => cx + 2 + Math.floor((i * iw) / Math.max(n, 1));
  for (let i = 0; i < n; i++) {
    const x = colX(i);
    const bw = Math.max(1, colX(i + 1) - x - (iw / n >= 4 ? 1 : 0));
    const a = Math.round((0.15 + ((card.alt?.[i] ?? 0) / altTop) * 0.75) * tall);
    if (a > 0) fill(x, base - a, colX(i + 1) - x, a, C.hill);
    const pw = card.power[i];
    const h = Math.round(Math.min(pw / top, 1) * tall);
    if (h > 0) fill(x, base - h, bw, h, ZONES[zoneOf(pw / ftp)]);
  }
  for (let i = 0; i < n && hrs.length; i++) {
    const hr = card.hr[i];
    if (hr > 0) fill(colX(i), base - Math.round(((hr - hrLo) / (hrHi - hrLo)) * tall), Math.max(1, colX(i + 1) - colX(i)), 1, C.hr);
  }
  const ftpY = base - Math.round((ftp / top) * tall);
  for (let x = cx + 2; x < cx + cw - 2; x += 3) fill(x, ftpY, 1, 1, C.txt);
  text('POWER', cx + 3, cy + 2, 1, C.sub);
  if (hrs.length) right('HEART RATE', cx + cw - 3, cy + 2, 1, C.hr);
  right('ELEVATION', cx + cw - 3 - (hrs.length ? textWidth('HEART RATE  ', 1) : 0), cy + 2, 1, C.hill);

  text('RIDE YOUR TRAINER IN THE BROWSER', 5, H - 6, 1, C.sub);
  right('ZWOFT.STARTLIST.EU', W - 5, H - 6, 1, C.acc);
}
