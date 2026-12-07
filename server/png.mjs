// A small PNG encoder (truecolour, 8 bit, no alpha) for the server's
// link-preview pictures: no image library on the Uberspace host.

import zlib from 'node:zlib';

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** PNG bytes of `rgb` (width × height × 3 bytes, row by row). */
export function encodePng(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8; // bit depth
  head[9] = 2; // truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Paints on a small grid (`draw(fill)`, grid units) and scales it up `px` times into a PNG. */
export function paintPng(gw, gh, px, draw) {
  const grid = new Uint8Array(gw * gh * 3);
  const fill = (x, y, w, h, color) => {
    const v = parseInt(color.slice(1), 16);
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(gw, Math.floor(x + w));
    const y1 = Math.min(gh, Math.floor(y + h));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const i = (yy * gw + xx) * 3;
        grid[i] = v >> 16;
        grid[i + 1] = (v >> 8) & 0xff;
        grid[i + 2] = v & 0xff;
      }
    }
  };
  draw(fill);
  const w = gw * px;
  const big = new Uint8Array(w * gh * px * 3);
  for (let y = 0; y < gh * px; y++) {
    const gy = Math.floor(y / px);
    for (let x = 0; x < w; x++) {
      const s = (gy * gw + Math.floor(x / px)) * 3;
      const d = (y * w + x) * 3;
      big[d] = grid[s];
      big[d + 1] = grid[s + 1];
      big[d + 2] = grid[s + 2];
    }
  }
  return encodePng(w, gh * px, big);
}
