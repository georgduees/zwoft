// A fingerprint of the cart sources (cart/**/*.p8 and *.lua). The export
// writes it next to the exported cart (public/cart/source.sha), and
// tests/cart-export.test.ts fails when the sources changed since: run
// `npm run carts` (needs PICO-8) and commit public/cart.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function cartHash(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(p8|lua)$/.test(e.name)) files.push(p);
    }
  };
  walk(dir);
  const h = crypto.createHash('sha256');
  for (const f of files) {
    h.update(path.relative(dir, f));
    h.update('\0');
    h.update(fs.readFileSync(f));
  }
  return h.digest('hex');
}
