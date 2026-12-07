// Bundles each cart for the export: resolves #include, drops the global
// functions a cart never calls (repeatedly, so whole chains go: T.tabs ->
// O.tabbar -> M.tab) and the top-level locals only they used, and strips
// comments (they count towards PICO-8's compressed size). The sources stay
// shared and complete; each exported cart carries only what it uses.
//   bundle(cart)        the cart's Lua as exported
//   writeBundles(out)   cart/*.p8 -> out/*.p8 with the bundled Lua inline
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'cart');

function source(file) {
  const text = fs.readFileSync(path.join(dir, file), 'utf8');
  const lua = file.endsWith('.p8') ? text.split('__lua__\n')[1]?.split(/\n__\w+__/)[0] ?? '' : text;
  return lua.replace(/^#include (.+)$/gm, (_, f) => source(f.trim()));
}

/** Removes -- comments outside strings, then blank lines. */
export function stripComments(lua) {
  const out = [];
  for (const line of lua.split('\n')) {
    let s = '';
    let q = null;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        s += c;
        if (c === '\\') { s += line[++i] ?? ''; continue; }
        if (c === q) q = null;
      } else if (c === '"' || c === "'") {
        q = c;
        s += c;
      } else if (c === '-' && line[i + 1] === '-') {
        break;
      } else {
        s += c;
      }
    }
    if (s.trim()) out.push(s.replace(/\s+$/, ''));
  }
  return out.join('\n');
}

/** Top-level blocks: `function a.b(` (to the `end` at column 0, or on one line) and `local x=` lines. */
function blocks(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].match(/^function ([A-Za-z_][\w.:]*)\(/);
    const l = lines[i].match(/^local ([A-Za-z_]\w*)=/);
    if (f) {
      let j = i;
      if (!/\bend$/.test(lines[i]) || /^function [^\n]*\)\s*$/.test(lines[i])) {
        j = i + 1;
        while (j < lines.length && lines[j] !== 'end') j++;
      }
      out.push({ name: f[1], from: i, to: j });
      i = j;
    } else if (l && !/^local function/.test(lines[i])) {
      // single-line locals only (tables split over lines stay)
      const open = (lines[i].match(/[{(]/g) ?? []).length - (lines[i].match(/[})]/g) ?? []).length;
      if (open === 0) out.push({ name: l[1], from: i, to: i, local: true });
    }
  }
  return out;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Drops global functions and top-level locals nothing else refers to, until none is left. */
export function shake(lua) {
  let lines = lua.split('\n');
  for (;;) {
    const text = lines.join('\n');
    const dead = blocks(lines).filter((b) => {
      const key = b.name.split(/[.:]/).pop();
      const own = lines.slice(b.from, b.to + 1).join('\n');
      const rest = text.replace(own, '');
      // a.b / a:b / bare name; a field name must not be used anywhere else
      const re = b.local || !b.name.includes('.') && !b.name.includes(':')
        ? new RegExp(`(^|[^\\w.:])${esc(key)}\\b`)
        : new RegExp(`[.:]${esc(key)}\\b|\\b${esc(key)}\\s*=`);
      return !re.test(rest) && !['_init', '_update', '_update60', '_draw'].includes(b.name);
    });
    if (!dead.length) return lines.join('\n');
    const drop = new Set(dead.flatMap((b) => Array.from({ length: b.to - b.from + 1 }, (_, k) => b.from + k)));
    lines = lines.filter((_, i) => !drop.has(i));
  }
}

/** The cart's Lua as exported. */
export function bundle(cart) {
  return shake(stripComments(source(cart)));
}

/** Writes every cart with its bundled Lua inline into `out`. */
export function writeBundles(out) {
  fs.mkdirSync(out, { recursive: true });
  for (const cart of fs.readdirSync(dir).filter((f) => f.endsWith('.p8'))) {
    const text = fs.readFileSync(path.join(dir, cart), 'utf8');
    const [head, rest] = text.split('__lua__\n');
    const tail = rest.slice(rest.search(/\n__\w+__\n/) + 1);
    fs.writeFileSync(path.join(out, cart), `${head}__lua__\n${bundle(cart)}\n${tail}`);
  }
}
