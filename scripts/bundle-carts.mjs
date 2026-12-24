// Bundles each cart for the export: resolves #include, drops the global
// functions a cart never calls (repeatedly, so whole chains go: T.tabs ->
// O.tabbar -> M.tab) and the top-level locals only they used, and strips
// comments (they count towards PICO-8's compressed size). The sources stay
// shared and complete; each exported cart carries only what it uses.
// Then writes named constants out as numbers (inline: ACC -> 9, ZK.mi ->
// .621) and packs for tokens (pack): f(1,2,3,4,5) ->
// f(unpack(split"1,2,3,4,5")), {1,2,3} -> split"1,2,3" and a=1 b=2 ->
// a,b=1,2, so the sources stay plain.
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
      // to the line that closes its last bracket (a table over several lines)
      let open = 0;
      let j = i - 1;
      do {
        const s = lines[++j].replace(/"[^"]*"/g, '');
        open += (s.match(/[{(]/g) ?? []).length - (s.match(/[})]/g) ?? []).length;
      } while (open > 0 && j < lines.length - 1);
      if (open === 0) out.push({ name: l[1], from: i, to: j, local: true });
      i = j;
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

const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)`;
const LIT = String.raw`${NUM}|0x[\da-f.]+|(?:split)?"[^"\\]*"|true|false|\{\}`;
// a name of its own: no field (`a.b`), but `..b` is
const BARE = String.raw`(?<![\w:]|(?<!\.)\.)`;
const LHS = String.raw`[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*`;
// outside a string: an even number of quotes before
const free = (line, i) => (line.slice(0, i).match(/"/g) ?? []).length % 2 === 0;

/** Applies `fn` to the code of a line, not to its strings. */
const code = (line, fn) => line.split(/("(?:\\.|[^"\\])*")/).map((s, i) => (i % 2 ? s : fn(s))).join('');

/**
 * Writes named constants out and drops their definitions: top-level lines
 * of only `NAME=number` (the colour roles) and `NAME={key=number,...}` (the
 * tunables). Only capital names that are never assigned again, and tables
 * that are only ever read as `NAME.key`.
 */
export function inline(lua) {
  const lines = lua.split('\n');
  const pair = new RegExp(String.raw`([A-Z]\w*)=(${NUM})(?=\s|$)`, 'g');
  const row = new RegExp(String.raw`^(?:[A-Z]\w*=${NUM}(?:\s+|$))+$`);
  const table = new RegExp(String.raw`^([A-Z]\w*)=\{((?:\w+=${NUM},?)+)\}$`);
  const values = new Map();
  const defs = new Set();
  const rest = (skip) => lines.filter((_, i) => i !== skip).join('\n').replace(/"(?:\\.|[^"\\])*"/g, '""');
  lines.forEach((l, i) => {
    const t = l.match(table);
    if (t) {
      const keys = new Map(t[2].split(',').filter(Boolean).map((p) => p.split('=')));
      const uses = [...rest(i).matchAll(new RegExp(String.raw`${BARE}${t[1]}\b(?:\.(\w+))?(\s*(?:[-+*/%\\^]|\.\.)?=(?!=))?`, 'g'))];
      if (uses.some((u) => !keys.has(u[1]) || u[2])) return;
      for (const [k, v] of keys) values.set(`${t[1]}.${k}`, v);
      defs.add(i);
    } else if (row.test(l)) {
      const pairs = [...l.matchAll(pair)];
      const other = rest(i);
      if (pairs.some(([, n]) => new RegExp(String.raw`${BARE}${n}\b\s*(?:(?:,[\w.]+)+|[-+*/%\\^]|\.\.)?=(?!=)`).test(other))) return;
      for (const [, n, v] of pairs) values.set(n, v);
      defs.add(i);
    }
  });
  if (!values.size) return lua;
  const names = new RegExp(String.raw`${BARE}(${[...values.keys()].sort((a, b) => b.length - a.length).map(esc).join('|')})\b(\.?)`, 'g');
  // `60..` would read as a broken number: a space before the dots
  return lines.filter((_, i) => !defs.has(i)).map((l) => code(l, (s) => s.replace(names, (_, n, dot) => values.get(n) + (dot ? ' .' : '')))).join('\n');
}

/**
 * Token packing, each step saves tokens and keeps the meaning:
 * a call with 5+ plain numbers takes them from one string (n tokens -> 4),
 * so does a table of 3+ (1 + n -> 2), and a line of only `name=literal`
 * statements becomes one assignment (1 token per statement after the first; literals only, so
 * the order cannot matter).
 */
export function pack(lua) {
  const call = new RegExp(String.raw`\b([A-Za-z_][\w.:]*)\((${NUM}(?:,${NUM}){4,})\)`, 'g');
  const list = new RegExp(String.raw`(?<!split)\{(${NUM}(?:,${NUM}){2,})\}`, 'g');
  const row = new RegExp(String.raw`^(\s*)((?:(?:${LHS})=(?:${LIT})\s+)*(?:${LHS})=(?:${LIT}))$`);
  const one = new RegExp(String.raw`(${LHS})=(${LIT})(?=\s|$)`, 'g');
  // neighbouring rows at one indent first become one line
  const lines = [];
  for (const l of lua.split('\n')) {
    const p = lines.at(-1);
    const ind = (x) => x.match(/^\s*/)[0];
    if (p !== undefined && row.test(l) && row.test(p) && !/^\s*local\b/.test(l + p) && ind(l) === ind(p)) lines[lines.length - 1] = `${p} ${l.trim()}`;
    else lines.push(l);
  }
  return lines.map((line) => {
    line = line.replace(call, (m, f, args, i) => (free(line, i) && !/^function$/.test(f) ? `${f}(unpack(split"${args}"))` : m));
    line = line.replace(list, (m, nums, i) => (free(line, i) ? `split"${nums}"` : m));
    const r = line.match(row);
    if (!r || /^\s*local\b/.test(line)) return line;
    const parts = [...r[2].matchAll(one)].map((m) => [m[1], m[2]]);
    const names = parts.map((p) => p[0]);
    const clash = names.some((a, i) => names.some((b, j) => i !== j && (a === b || b.startsWith(`${a}.`))));
    // a string holding ` x=1` would split wrong: the parts must give the line back
    const same = parts.map((p) => p.join('=')).join(' ') === r[2].replace(/\s+/g, ' ');
    return clash || !same || parts.length < 2 ? line : `${r[1]}${names.join(',')}=${parts.map((p) => p[1]).join(',')}`;
  }).join('\n');
}

/** Nobody listens (ui.on is gone): the ui.emit lines go too. */
function mute(lua) {
  return /\bui\.on\b/.test(lua) ? lua : shake(lua.replace(/^\s*ui\.emit\([^()\n]*\)\n/gm, ''));
}

/** The cart's Lua as exported. */
export function bundle(cart) {
  return pack(inline(mute(shake(unshaken(cart)))));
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
