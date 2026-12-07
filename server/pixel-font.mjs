// Zwoft's own 3x5 pixel font (upper case, digits, a few signs), shared by
// the browser's share images and the server's link-preview pictures. Each
// glyph: 5 rows of 3 bits, "1" = pixel.

const G = {
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110',
  E: '111100110100111', F: '111100110100100', G: '011100101101011', H: '101101111101101',
  I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111',
  M: '101111111101101', N: '110101101101101', O: '010101101101010', P: '110101110100100',
  Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101011', V: '101101101010010', W: '101101111111101', X: '101101010101101',
  Y: '101101010010010', Z: '111001010100111',
  0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110',
  4: '101101111001001', 5: '111100110001110', 6: '011100111101111', 7: '111001010010010',
  8: '111101111101111', 9: '111101111001110',
  '.': '000000000000010', ':': '000010000010000', '/': '001001010100100', '-': '000000111000000',
  '%': '101001010100101', '+': '000010111010000', "'": '010010000000000', ' ': '000000000000000',
};

export const GLYPH_W = 3;
export const GLYPH_H = 5;
/** horizontal advance per character, in glyph pixels */
export const ADVANCE = 4;

/** Whether the font draws this character (after upper-casing). */
export const hasGlyph = (ch) => ch in G;

export function textWidth(text, scale) {
  return text.length ? (text.length * ADVANCE - 1) * scale : 0;
}

/** Draws text through `fill(x, y, w, h, colour)`; unknown characters are left blank. */
export function drawText(fill, text, x, y, scale, color) {
  [...text.toUpperCase()].forEach((ch, i) => {
    const glyph = G[ch];
    if (!glyph) return;
    for (let p = 0; p < 15; p++) {
      if (glyph[p] === '1') fill(x + (i * ADVANCE + (p % 3)) * scale, y + Math.floor(p / 3) * scale, scale, scale, color);
    }
  });
}
