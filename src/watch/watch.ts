// The spectator page (watch.html#CODE): joins a room as a spectator and
// shows the course with everybody on it, the standings, the race phase and
// the result. Without a code it lists the public rooms.

import { ErrorCode } from '../../server/protocol.mjs';
import { tackOf } from '../../server/rules/lanes.mjs';
import { site } from '../../site.config.ts';
import { NetStatus } from '../bridge/layout';
import { parseRoomCode } from '../host/room-code';
import { RoomClient } from '../net/room-client';
import { routeOf, ROUTES, along, type Route } from '../net/routes';
import { webSocketTransport } from '../net/transport';
import { drawText, textWidth } from '../share/pixel-font';
import { BOT_ID0, JERSEY_COLORS, botLabel, coursePoint, courseY, phaseLine, standings } from './view';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel) as T;
const api = new URL(site.api);
const transport = webSocketTransport(`${api.protocol === 'https:' ? 'wss' : 'ws'}://${api.host}${api.pathname}/rooms/ws`);

let order: number[] | null = null;
let result: number[] | null = null;
let tacks: number[] = [];
/** sprint and climb points of this race, by rider id */
let primes = { sprint: new Map<number, number>(), climb: new Map<number, number>() };
let retry: ReturnType<typeof setTimeout> | null = null;
const client = new RoomClient(transport, {
  onStatus: (status) => {
    if (status === NetStatus.ERROR && client.error === ErrorCode.NOT_FOUND) {
      note(`Nobody rides in room ${code} right now. Trying again every 10 s…`);
      retry = setTimeout(() => watch(code!), 10_000);
    } else if (status === NetStatus.JOINED) note('');
    else if (status === NetStatus.CONNECTING) note('connecting…');
  },
  onOrder: (ids) => { order = ids; },
  onResult: (ids) => { result = ids; showResult(); },
  onTacks: (at) => { tacks = at; },
  onRace: (race) => {
    if (race[0] !== 4) { result = null; showResult(); }
    if (race[0] === 2) primes = { sprint: new Map(), climb: new Map() };
  },
  onPrime: (type, id, _place, points) => { primes[type].set(id, (primes[type].get(id) ?? 0) + points); },
});

let code = parseRoomCode(location.hash);

function note(text: string): void {
  $('#note').textContent = text;
}

function watch(c: string): void {
  if (retry) clearTimeout(retry);
  retry = null;
  code = c;
  order = null;
  result = null;
  tacks = [];
  $('#pick').hidden = true;
  $('#live').hidden = false;
  $('#title').textContent = `room ${c}`;
  client.leave();
  client.join({ code: c, route: 0, name: 'WATCH', jersey: 0, public: false, watch: true });
}

// --- picking a room ---
async function listRooms(): Promise<void> {
  if (code) return;
  try {
    const rooms = await (await fetch(`${site.api}/rooms`)).json() as { code: string; route: number; riders: number }[];
    const table = $<HTMLTableElement>('#rooms');
    table.textContent = '';
    for (const r of rooms) {
      const tr = table.insertRow();
      tr.insertCell().textContent = routeOf(r.route)?.name ?? `route ${r.route}`;
      tr.insertCell().textContent = `${r.riders} riding`;
      const a = document.createElement('a');
      a.href = `#${r.code}`;
      a.textContent = `watch #${r.code}`;
      tr.insertCell().append(a);
    }
    $('#no-rooms').hidden = rooms.length > 0;
  } catch {
    $('#no-rooms').hidden = false;
    $('#no-rooms').textContent = 'The room server cannot be reached right now.';
  }
}
$<HTMLFormElement>('#code-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = parseRoomCode($<HTMLInputElement>('#code').value);
  if (c) location.hash = c;
  else $<HTMLInputElement>('#code').select();
});
window.addEventListener('hashchange', () => {
  const c = parseRoomCode(location.hash);
  if (c) watch(c);
});

// --- live view ---
const canvas = $<HTMLCanvasElement>('#course');
const ctx = canvas.getContext('2d')!;
const route = (): Route => routeOf(client.route) ?? ROUTES[0]!;
const crit = () => (client.race?.[0] ?? 0) > 0;

function drawCourse(): void {
  const r = route();
  const { width: w, height: h } = canvas;
  ctx.fillStyle = '#29adff';
  ctx.fillRect(0, 0, w, h);
  // hills and road
  for (let x = 0; x < w; x++) {
    const y = courseY(r, x / (w - 1), h);
    ctx.fillStyle = '#008751';
    ctx.fillRect(x, y, 1, h - y);
    ctx.fillStyle = '#5f574f';
    ctx.fillRect(x, y, 1, 2);
  }
  if (crit()) {
    // start/finish and item boxes
    ctx.fillStyle = '#fff1e8';
    ctx.fillRect(0, 0, 2, h);
    for (const box of [200, 600, 1000, 1400]) {
      const p = coursePoint(r, box, w, h);
      ctx.fillStyle = '#ff6c24';
      ctx.fillRect(p.x - 1, p.y - 4, 3, 3);
    }
    ctx.fillStyle = '#000';
    for (const t of tacks) {
      const p = coursePoint(r, tackOf(t).m, w, h);
      ctx.fillRect(p.x - 1, p.y - 1, 3, 1);
    }
  }
  // riders: bots small, people with their name
  const peers = [...client.peers.values()].sort((a, b) => b.id - a.id);
  const labels: { x: number; y: number }[] = [];
  const dots: { x: number; y: number }[] = [];
  const fill = (x: number, y: number, fw: number, fh: number, c: string) => { ctx.fillStyle = c; ctx.fillRect(x, y, fw, fh); };
  for (const peer of peers) {
    const m = client.distanceOf(peer);
    if (m === null) continue;
    const p = coursePoint(r, m, w, h);
    // a bunch: stack riders who would cover each other
    while (dots.some((d) => Math.abs(d.x - p.x) < 4 && d.y === p.y)) p.y -= 4;
    dots.push({ ...p });
    const color = JERSEY_COLORS[peer.jersey % JERSEY_COLORS.length]!;
    const s = peer.id >= BOT_ID0 ? 3 : 5;
    ctx.fillStyle = '#000';
    ctx.fillRect(p.x - (s >> 1) - 1, p.y - s - 2, s + 2, s + 2);
    ctx.fillStyle = color;
    ctx.fillRect(p.x - (s >> 1), p.y - s - 1, s, s);
    if (peer.id < BOT_ID0) {
      let ly = p.y - s - 9;
      while (labels.some((l) => Math.abs(l.x - p.x) < 34 && Math.abs(l.y - ly) < 7)) ly -= 7;
      labels.push({ x: p.x, y: ly });
      const tw = textWidth(peer.name, 1);
      const lx = Math.min(w - tw - 1, Math.max(1, Math.round(p.x - tw / 2)));
      fill(lx - 1, Math.max(0, ly) - 1, tw + 1, 7, '#1d2b53');
      drawText(fill, peer.name, lx, Math.max(1, ly), 1, color);
    }
  }
}

function drawTable(): void {
  const laps = crit() ? client.race?.[3] ?? 0 : 0;
  const rows = standings([...client.peers.values()], (p) => client.distanceOf(p), crit() ? order : null, laps);
  const table = $<HTMLTableElement>('#standings');
  table.textContent = '';
  const head = table.createTHead().insertRow();
  for (const t of ['#', 'rider', laps ? 'lap' : 'km', 'gap', 'km/h', 'W/kg']) {
    const th = document.createElement('th');
    th.textContent = t;
    head.append(th);
  }
  const body = table.createTBody();
  rows.forEach((row, i) => {
    const tr = body.insertRow();
    if (row.bot) tr.classList.add('bot');
    if (row.finished) tr.classList.add('done');
    tr.insertCell().textContent = String(i + 1);
    const name = tr.insertCell();
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = row.color;
    name.append(dot, row.name + (row.bot ? ` (${botLabel(row.name)})` : ''));
    const cells = [
      laps ? `${row.lap}/${laps}` : (row.m / 1000).toFixed(2),
      i === 0 || row.finished ? '' : `+${Math.round(row.gapM)} m`,
      row.speedKmh.toFixed(1),
      row.wattsPerKg.toFixed(1),
    ];
    for (const c of cells) {
      const td = tr.insertCell();
      td.className = 'n';
      td.textContent = c;
    }
  });
  const phase = phaseLine(client.race);
  $('#phase').textContent = phase || route().name;
  $('#phase').classList.toggle('go', client.race?.[0] === 3);
  $('#rule').textContent = crit() ? `${route().name} · ${client.real ? 'REAL (W/kg)' : 'ARCADE (equal effort)'}` : `${(route().km).toFixed(1)} km loop`;
  const people = rows.filter((r) => !r.bot).length;
  $('#riders').textContent = `${people} ${people === 1 ? 'person' : 'people'}${rows.length > people ? ` + ${rows.length - people} bots` : ''}`;
  $('#standings-title').textContent = crit() ? 'Standings' : 'Riders';
  $('#primes').textContent = primeLine();
}

/** The sprint and climb leaders: 'sprint: BOLT 8 · climb: PIXIE 5' (most points, ties: who scored first). */
function primeLine(): string {
  const parts: string[] = [];
  for (const type of ['sprint', 'climb'] as const) {
    let best: [number, number] | null = null;
    for (const [id, p] of primes[type]) if (!best || p > best[1]) best = [id, p];
    if (best) parts.push(`${type}: ${client.peers.get(best[0])?.name ?? `#${best[0]}`} ${best[1]}`);
  }
  return parts.join(' · ');
}

function showResult(): void {
  $('#result-card').hidden = !result;
  const ol = $('#result');
  ol.textContent = '';
  for (const id of result ?? []) {
    const li = document.createElement('li');
    const peer = client.peers.get(id);
    li.textContent = (peer?.name ?? `#${id}`) + (id >= BOT_ID0 ? ` (${botLabel(peer?.name ?? '')})` : '');
    ol.append(li);
  }
}

let lastTable = 0;
function frame(now: number): void {
  if (client.status === NetStatus.JOINED) {
    drawCourse();
    if (now - lastTable > 500) { drawTable(); lastTable = now; }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// tests and the console
declare global { interface Window { __watch?: { client: RoomClient; along: typeof along } } }
window.__watch = { client, along };

if (code) watch(code);
else {
  void listRooms();
  setInterval(() => void listRooms(), 10_000);
}
