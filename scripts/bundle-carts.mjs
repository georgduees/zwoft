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

/** Top-level blocks: `function a.b(` / `local function f(` (to the `end` at column 0, or on one line) and `local x=` lines. */
function blocks(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].match(/^(?:local )?function ([A-Za-z_][\w.:]*)\(/);
    const l = lines[i].match(/^local ([A-Za-z_]\w*)=/);
    if (f) {
      let j = i;
      if (!/\bend$/.test(lines[i]) || /^(?:local )?function [^\n]*\)\s*$/.test(lines[i])) {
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

// `..` (and `...`) is no field access: a space, so `"lv"..lvl()` calls lvl
const concat = (s) => s.replace(/\.\.\.?/g, ' ~ ');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// the module tables: `br.on` is no use of `ui.on`; any other name before
// `.key` (a local alias, `ui.a.text`, `s.draw`) keeps a field function
const MODULES = new Set(['A', 'M', 'O', 'T', 'ui', 'br', 'X', 'Z', 'ZK']);
const ALIAS = { A: 'ui.a', M: 'ui.m', O: 'ui.o', T: 'ui.t' };

/** Whether `rest` may use the field function `name` (`tbl.key`). */
function usesField(rest, name) {
  const i = Math.max(name.lastIndexOf('.'), name.lastIndexOf(':'));
  const tbl = name.slice(0, i);
  const key = name.slice(i + 1);
  const re = new RegExp(`(?<![\\w.])([A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*)?\\s*[.:]\\s*${esc(key)}\\b`, 'g');
  for (const m of concat(rest).matchAll(re)) {
    const owner = m[1] ?? '';
    if (owner === tbl || ALIAS[owner] === tbl || ALIAS[tbl] === owner) return true;
    // f().key, t[i].key, a local alias: may be it
    if (!MODULES.has(owner)) return true;
  }
  // a table constructor or assignment naming the key (`{draw=f}`) is no call
  return false;
}

/** Drops global functions and top-level locals nothing else refers to, until none is left. */
export function shake(lua) {
  let lines = lua.split('\n');
  for (;;) {
    const text = lines.join('\n');
    const dead = blocks(lines).filter((b) => {
      const key = b.name.split(/[.:]/).pop();
      const own = lines.slice(b.from, b.to + 1).join('\n');
      const rest = text.replace(own, '');
      // bare name anywhere, or a field through its own table (or an alias)
      const field = b.name.includes('.') || b.name.includes(':');
      const used = field ? usesField(rest, b.name) : new RegExp(`(^|[^\\w.:])${esc(key)}\\b`).test(concat(rest));
      return !used && !['_init', '_update', '_update60', '_draw'].includes(b.name);
    });
    if (!dead.length) return lines.join('\n');
    const drop = new Set(dead.flatMap((b) => Array.from({ length: b.to - b.from + 1 }, (_, k) => b.from + k)));
    lines = lines.filter((_, i) => !drop.has(i));
  }
}

/** The cart's Lua with includes and without comments, before shaking. */
export function unshaken(cart) {
  return stripComments(source(cart));
}

/** The cart's Lua as exported. */
export function bundle(cart) {
  return shake(unshaken(cart));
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
