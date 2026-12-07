// Counts PICO-8 tokens per cart (approximation of PICO-8's rules: names,
// numbers, strings, operators and keywords count 1; end, local, closing
// brackets, , . : ; and comments are free; a minus before a number is part
// of it). Resolves #include like PICO-8. Usage: node scripts/tokens.mjs
import fs from 'node:fs';
import path from 'node:path';
import { bundle } from './bundle-carts.mjs';

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'cart');
const LIMIT = 8192;
const FREE = new Set(['end', 'local', ')', ']', '}', ',', '.', ':', ';']);

function source(file) {
  const text = fs.readFileSync(path.join(dir, file), 'utf8');
  const lua = file.endsWith('.p8') ? text.split('__lua__')[1]?.split(/\n__\w+__/)[0] ?? '' : text;
  return lua.replace(/^#include (.+)$/gm, (_, f) => source(f.trim()));
}

export function count(lua) {
  const code = lua.replace(/--\[\[[\s\S]*?\]\]/g, ' ').replace(/--[^\n]*/g, ' ');
  const re = /\[\[[\s\S]*?\]\]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|0x[\da-f.]+|0b[01.]+|\d+\.?\d*(?:e-?\d+)?|\.\d+|[A-Za-z_]\w*|\.\.\.|\.\.=?|[<>=!~]=|>>>?=?|<<>|>><|<<=?|\/\/=?|\\=|[+\-*\/%^&|@$#]=?|\S/gi;
  let n = 0;
  let prev = '';
  for (const m of code.matchAll(re)) {
    const t = m[0];
    if (FREE.has(t)) { prev = t; continue; }
    // "-5": the minus is part of the number unless it follows a value
    if (/^[\d.]/.test(t) && prev === '-' ) { prev = t; continue; }
    n++;
    prev = t;
  }
  return n;
}

/** Tokens per cart as exported (bundled, unused functions dropped): { 'zwoft-ride.p8': 7967, ... } */
export function cartTokens() {
  return Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.p8')).map((cart) => [cart, count(bundle(cart))]));
}
/** Tokens per cart with everything included (before bundling). */
export function sourceTokens() {
  return Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.p8')).map((cart) => [cart, count(source(cart))]));
}
export { LIMIT };

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  let over = false;
  const all = sourceTokens();
  for (const [cart, n] of Object.entries(cartTokens())) {
    over ||= n > LIMIT;
    console.log(`${cart.padEnd(16)} ${String(n).padStart(5)} / ${LIMIT}  (${LIMIT - n} free, ${all[cart] - n} unused dropped)`);
  }
  process.exitCode = over ? 1 : 0;
}
