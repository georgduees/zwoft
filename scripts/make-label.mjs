// Draws the 128x128 cartridge label (road, sun, "ZWOFT" logo) and writes
// it into the __label__ section of cart/zwoft.p8 (the PICO-8 web export
// requires a label) and as public/label.png (favicon, OG image source).
// Run: node scripts/make-label.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cartPath = path.join(root, 'cart/zwoft.p8');

const W = 128;
const px = Array.from({ length: W }, () => new Array(W).fill(0));
const set = (x, y, c) => { if (x >= 0 && x < W && y >= 0 && y < W) px[y][x] = c; };
const rect = (x0, y0, x1, y1, c) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, c); };

// sky bands, dark to light towards the horizon
const bands = [[0, 1], [22, 2], [38, 14], [50, 9]];
for (const [y0, c] of bands) rect(0, y0, 127, 63, c);
// sun with horizontal cut lines
for (let y = 36; y <= 63; y++) for (let x = 40; x <= 88; x++) {
  const d = Math.hypot(x - 64, y - 63);
  if (d <= 24 && !(y > 48 && y % 4 === 0)) set(x, y, d < 18 ? 10 : 9);
}
// hills
for (let x = 0; x < W; x++) {
  const h = Math.round(6 + 4 * Math.sin(x / 13) + 3 * Math.sin(x / 5.3));
  rect(x, 63 - h, x, 63, 3);
}
// ground and road in perspective
rect(0, 64, 127, 127, 3);
for (let y = 64; y < W; y++) {
  const p = (y - 64) / 63;
  const half = Math.round(4 + p * 60);
  rect(64 - half, y, 64 + half, y, 5);
  if (Math.floor((y - 64) / (2 + p * 6)) % 2 === 0) { set(64 - half, y, 7); set(64 + half, y, 7); }
  const dash = Math.floor(Math.sqrt(y - 63) * 2.2) % 2 === 0;
  if (dash) rect(64 - Math.round(p * 2), y, 64 + Math.round(p * 2), y, 10);
  if (y % 2 === 0) { set(64 - half - 1, y, 11); set(64 + half + 1, y, 11); }
}

// 5x7 block font for the logo
const font = {
  Z: ['11111', '00011', '00110', '01100', '11000', '11000', '11111'],
  W: ['11011', '11011', '11011', '11111', '11111', '11011', '10001'],
  O: ['01110', '11011', '11011', '11011', '11011', '11011', '01110'],
  F: ['11111', '11000', '11000', '11110', '11000', '11000', '11000'],
  T: ['11111', '01110', '01110', '01110', '01110', '01110', '01110'],
};
const drawText = (text, x0, y0, scale, c, shadow) => {
  let x = x0;
  for (const ch of text) {
    const g = font[ch];
    g.forEach((row, gy) => [...row].forEach((bit, gx) => {
      if (bit !== '1') return;
      if (shadow !== undefined) rect(x + gx * scale + 2, y0 + gy * scale + 2, x + gx * scale + scale + 1, y0 + gy * scale + scale + 1, shadow);
      rect(x + gx * scale, y0 + gy * scale, x + gx * scale + scale - 1, y0 + gy * scale + scale - 1, c);
    }));
    x += 5 * scale + 4;
  }
};
const scale = 3;
const width = 5 * (5 * scale + 4) - 4;
drawText('ZWOFT', Math.round((W - width) / 2), 10, scale, 7, 8);

const label = px.map((row) => row.map((c) => c.toString(16)).join('')).join('\n');
let cart = fs.readFileSync(cartPath, 'utf8').replace(/\n__label__\n[\s\S]*?(?=\n__\w+__\n|$)/, '');
cart = `${cart.replace(/\n+$/, '')}\n\n__label__\n${label}\n`;
fs.writeFileSync(cartPath, cart);

// PICO-8 palette -> RGB PNG (no dependencies)
const PALETTE = ['000000', '1d2b53', '7e2553', '008751', 'ab5236', '5f574f', 'c2c3c7', 'fff1e8',
  'ff004d', 'ffa300', 'ffec27', '00e436', '29adff', '83769c', 'ff77a8', 'ffccaa'];
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
};
/** Writes a size x size PNG; `color(x, y)` returns a palette index. */
function writePng(file, size, color) {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    Buffer.from(PALETTE[color(x, y)], 'hex').copy(raw, y * (size * 3 + 1) + 1 + x * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bit, RGB
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(path.join(root, 'public', file), png);
}

fs.mkdirSync(path.join(root, 'public'), { recursive: true });
writePng('label.png', W, (x, y) => px[y][x]);
// app icons (PWA): label scaled by whole pixels on a navy frame, so the
// picture stays inside the safe zone of maskable icons
for (const [size, scale] of [[192, 1], [512, 3]]) {
  const pad = (size - W * scale) / 2;
  writePng(`icon-${size}.png`, size, (x, y) => {
    const lx = Math.floor((x - pad) / scale);
    const ly = Math.floor((y - pad) / scale);
    return lx >= 0 && lx < W && ly >= 0 && ly < W ? px[ly][lx] : 1;
  });
}
console.log('label written to cart/zwoft.p8, public/label.png and public/icon-192.png, icon-512.png');
