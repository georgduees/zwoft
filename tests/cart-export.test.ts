import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cartHash } from '../scripts/cart-hash.mjs';
import { LIMIT, cartTokens } from '../scripts/tokens.mjs';

describe('carts', () => {
  it('are exported from the current sources (else: npm run carts, commit public/cart)', () => {
    const sha = fs.readFileSync(new URL('../public/cart/source.sha', import.meta.url), 'utf8').trim();
    expect(sha, 'public/cart/zwoft.js is older than cart/: run npm run carts').toBe(cartHash(new URL('../cart', import.meta.url).pathname));
  });

  it('keep a reserve of tokens (warns early, before PICO-8 refuses)', () => {
    for (const [cart, n] of Object.entries(cartTokens())) expect(LIMIT - n, `${cart}: ${n} tokens`).toBeGreaterThanOrEqual(100);
  });
});
