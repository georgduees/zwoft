// zwoft-api: the small server helper behind https://andor.uber.space/zwoft-api
// (Uberspace web backend with --remove-prefix -> paths arrive without it).
// It keeps no tokens and no rides; only the results of scheduled event
// races (rider names as chosen in the game, places, times) in RESULTS_FILE.
//
//   GET  /health                     -> {ok, version, strava}
//   GET  /strava/login?return=URL    -> redirect to Strava's consent page
//   GET  /strava/callback            -> exchanges the code, redirects back to
//                                       URL#strava=<base64url token json>
//   POST /strava/refresh             {refresh_token} -> fresh tokens
//   POST /strava/upload?name=&type=&share=  body: FIT bytes, Authorization: Bearer
//                                       -> Strava upload status
//   GET  /strava/upload/:id          Authorization: Bearer -> upload status
//   GET  /rooms                      -> public group-ride rooms (lobby)
//   GET  /r/:code                    -> link preview page (OpenGraph) that
//                                       forwards to the game with #code
//   WS   /rooms/ws                   -> group-ride rooms (server/rooms.mjs,
//                                       protocol in server/protocol.mjs)
//   GET  /events/results[?limit=n]   -> event race results, newest first
//   GET  /events/results/:key        -> one result
//   GET  /e/:key                     -> share preview of a result (OpenGraph),
//                                       forwards to events.html#key
//   GET  /s/:data                    -> share preview of a ride (OpenGraph); the
//                                       link carries the ride (server/ride-card.mjs),
//                                       forwards to ride.html#s=data
//   GET  /s/:data.png                -> its 1200x630 picture
//
// Config (environment or ~/zwoft-api/strava.env): STRAVA_CLIENT_ID,
// STRAVA_CLIENT_SECRET, PORT (3210), PUBLIC_URL, SITE_URL, ALLOWED_ORIGINS
// (comma separated), STRAVA_BASE (tests), EVENTS_FILE (the schedule, default
// events.json next to this file), RESULTS_FILE (~/zwoft-api/results.json).

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { NET_VERSION } from './protocol.mjs';
import { Rooms } from './rooms.mjs';
import { CARD_GRID, cardSummary, decodeRideCard, drawRideCard } from './ride-card.mjs';
import { paintPng } from './png.mjs';
import { acceptWebSocket } from './websocket.mjs';

export const VERSION = '0.16.0';
/** ping interval; connections silent for 3 intervals are dropped */
export const PING_MS = 20_000;
const MAX_UPLOAD = 25 * 1024 * 1024;
/** request bodies held in memory at once (rides are well under 5 MB): the host is shared */
export const MAX_BODIES = 100 * 1024 * 1024;
/** open room connections: 20 full rooms */
export const MAX_CONNECTIONS = 1000;

/** Reads KEY=VALUE lines (comments and blanks ignored). */
export function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

export function loadConfig(env = process.env) {
  const file = env.ZWOFT_API_ENV ?? path.join(os.homedir(), 'zwoft-api', 'strava.env');
  const merged = { ...readEnvFile(file), ...env };
  return {
    port: Number(merged.PORT ?? 3210),
    publicUrl: (merged.PUBLIC_URL ?? 'https://andor.uber.space/zwoft-api').replace(/\/$/, ''),
    siteUrl: merged.SITE_URL ?? 'https://zwoft.startlist.eu/',
    clientId: merged.STRAVA_CLIENT_ID ?? '',
    clientSecret: merged.STRAVA_CLIENT_SECRET ?? '',
    stravaBase: (merged.STRAVA_BASE ?? 'https://www.strava.com').replace(/\/$/, ''),
    eventsFile: merged.EVENTS_FILE ?? path.join(path.dirname(new URL(import.meta.url).pathname), 'events.json'),
    resultsFile: merged.RESULTS_FILE ?? path.join(os.homedir(), 'zwoft-api', 'results.json'),
    allowedOrigins: (merged.ALLOWED_ORIGINS ?? 'https://zwoft.startlist.eu,https://www.duees.de,http://localhost:5173,http://localhost:4173')
      .split(',').map((s) => s.trim()).filter(Boolean),
  };
}

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

/** Reads a request body; `hold(n)` books its bytes and says whether there is room for them. */
function readBody(req, limit, hold) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      if (!hold(c.length)) { reject(Object.assign(new Error('busy, try again'), { status: 503 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** The request's URL, or null when it is none ("//" throws). */
function requestUrl(req) {
  return URL.canParse(req.url ?? '/', 'http://local') ? new URL(req.url ?? '/', 'http://local') : null;
}

/** Only return to pages of Zwoft itself. */
function allowedReturn(url, config) {
  try {
    const u = new URL(url);
    return config.allowedOrigins.includes(u.origin) ? u : null;
  } catch {
    return null;
  }
}

/** OAuth state: the page's one-time number (it checks it on return) before the return url. */
const loginState = (state) => {
  const m = state.match(/^([A-Za-z0-9_-]{16,64})\.(.*)$/);
  return m ? { nonce: m[1], url: m[2] } : { nonce: '', url: state };
};

const b64url = (s) => Buffer.from(s).toString('base64url');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Link preview for a room: OpenGraph tags, then on to the game. */
function previewPage(config, code, info) {
  const target = `${config.siteUrl}#${code}`;
  const who = info?.names.length ? `${info.names.slice(0, 4).join(', ')}${info.names.length > 4 ? ` +${info.names.length - 4}` : ''} riding now` : 'Pixel indoor cycling with your smart trainer';
  const title = `Ride with me on Zwoft · room ${code}`;
  const image = new URL('og/zwoft.png', config.siteUrl).href;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="description" content="${esc(who)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Zwoft">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(who)}">
<meta property="og:url" content="${esc(`${config.publicUrl}/r/${code}`)}">
<meta property="og:image" content="${esc(image)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0; url=${esc(target)}">
</head><body style="background:#111d35;color:#fff1e8;font-family:monospace">
<p><a style="color:#ff6c24" href="${esc(target)}">Join room ${esc(code)} on Zwoft</a></p>
<script>location.replace(${JSON.stringify(target)})</script></body></html>`;
}

/** The schedule, re-read when the file changes (checked at most once a minute). */
function scheduleReader(file) {
  let cached = null;
  let mtime = 0;
  let checked = -Infinity;
  return () => {
    if (!file || Date.now() - checked < 60_000) return cached;
    checked = Date.now();
    try {
      const m = fs.statSync(file).mtimeMs;
      if (m !== mtime) { cached = JSON.parse(fs.readFileSync(file, 'utf8')); mtime = m; }
    } catch {
      cached = null;
    }
    return cached;
  };
}

/** Event results, newest last, kept in a JSON file (the last MAX_RESULTS). */
export const MAX_RESULTS = 300;
function resultStore(file) {
  let list = [];
  try { if (file) list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { list = []; }
  return {
    all: () => list,
    get: (key) => list.find((r) => r.key === key) ?? null,
    add(record) {
      // a start has one race: a room opened again later (by its link) does not replace the result
      if (list.some((r) => r.key === record.key)) return;
      list = [...list, record].slice(-MAX_RESULTS);
      if (!file) return;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(list));
        fs.renameSync(`${file}.tmp`, file);
      } catch (error) {
        console.warn('saving results failed', error);
      }
    },
  };
}

const fmtTime = (s) => (s === null ? 'DNF' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);

/** Link preview for an event result. */
function resultPage(config, key, r) {
  const target = `${new URL('events.html', config.siteUrl).href}#${key}`;
  const people = r ? r.riders.filter((x) => !x.bot) : [];
  const title = r ? `${r.name}${r.pen ? ` ${r.pen}` : ''} · Zwoft race result` : 'Zwoft race result';
  const text = r ? people.slice(0, 3).map((x) => `${x.place}. ${x.name} ${fmtTime(x.timeS)}`).join(' · ') || 'Race result' : 'Race result';
  const image = new URL('og/zwoft.png', config.siteUrl).href;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="description" content="${esc(text)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Zwoft">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(text)}">
<meta property="og:url" content="${esc(`${config.publicUrl}/e/${key}`)}">
<meta property="og:image" content="${esc(image)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0; url=${esc(target)}">
</head><body style="background:#111d35;color:#fff1e8;font-family:monospace">
<p><a style="color:#ff6c24" href="${esc(target)}">${esc(title)}</a></p>
<script>location.replace(${JSON.stringify(target)})</script></body></html>`;
}

/** Link preview for a shared ride: its picture, then on to the ride page. */
function ridePage(config, data, card) {
  const target = `${new URL('ride.html', config.siteUrl).href}#s=${data}`;
  const title = card ? `${card.title || 'Indoor ride'} · ${cardSummary(card)}` : 'A ride on Zwoft';
  const text = card
    ? [card.elevationM && `${card.elevationM} m up`, card.npW && `NP ${card.npW} W`, card.tss && `TSS ${card.tss}`, card.avgHr && `HR ${card.avgHr}`]
      .filter(Boolean).join(' · ') + ' – ridden on Zwoft, pixel indoor cycling in the browser'
    : 'Pixel indoor cycling with your smart trainer';
  const image = card ? `${config.publicUrl}/s/${data}.png` : new URL('og/zwoft.png', config.siteUrl).href;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="description" content="${esc(text)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Zwoft">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(text)}">
<meta property="og:url" content="${esc(`${config.publicUrl}/s/${data}`)}">
<meta property="og:image" content="${esc(image)}"><meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(card ? `Ride stats: ${cardSummary(card)}` : 'Zwoft')}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${esc(image)}">
<meta http-equiv="refresh" content="0; url=${esc(target)}">
</head><body style="background:#111d35;color:#fff1e8;font-family:monospace">
<p><a style="color:#ff6c24" href="${esc(target)}">${esc(title)}</a></p>
<script>location.replace(${JSON.stringify(target)})</script></body></html>`;
}

/** Keeps only what the browser needs from Strava's token response. */
const tokens = (t) => ({
  access_token: t.access_token, refresh_token: t.refresh_token, expires_at: t.expires_at,
  athlete: t.athlete ? { id: t.athlete.id, firstname: t.athlete.firstname } : undefined,
});

export function createServer(config = loadConfig()) {
  config = { siteUrl: 'https://zwoft.startlist.eu/', maxBodies: MAX_BODIES, ...config };
  const configured = Boolean(config.clientId && config.clientSecret);

  async function strava(pathname, init) {
    // an answer that never comes must not hold the ride in memory for long
    const response = await fetch(`${config.stravaBase}${pathname}`, { ...init, signal: AbortSignal.timeout(60_000) });
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { message: text.slice(0, 200) }; }
    return { status: response.status, body };
  }

  /** bytes of request bodies in memory, over all requests */
  let bodies = 0;
  const results = resultStore(config.resultsFile);
  const rooms = new Rooms({ schedule: scheduleReader(config.eventsFile), onResult: (r) => results.add(r) });
  const server = http.createServer(async (req, res) => {
    const url = requestUrl(req);
    if (!url) { json(res, 400, { error: 'bad request' }); return; }
    const origin = req.headers.origin;
    const cors = origin && config.allowedOrigins.includes(origin)
      ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
    let held = 0;
    const hold = (n) => {
      if (bodies + n > config.maxBodies) return false;
      bodies += n;
      held += n;
      return true;
    };
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET,POST', 'access-control-allow-headers': 'authorization,content-type', 'access-control-max-age': '600' });
        res.end();
        return;
      }
      if (url.pathname === '/health') {
        json(res, 200, { ok: true, version: VERSION, strava: configured, net: NET_VERSION }, cors);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/rooms') {
        json(res, 200, rooms.list(), { ...cors, 'cache-control': 'no-store' });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/events/results') {
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), MAX_RESULTS);
        json(res, 200, results.all().slice(-limit).reverse(), { ...cors, 'cache-control': 'no-store' });
        return;
      }
      const resultKey = url.pathname.match(/^\/(?:events\/results|e)\/([a-z0-9-]{3,60}(?:-[A-D])?)$/);
      if (req.method === 'GET' && resultKey) {
        const r = results.get(resultKey[1]);
        if (url.pathname.startsWith('/e/')) {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          res.end(resultPage(config, resultKey[1], r));
        } else if (r) json(res, 200, r, cors);
        else json(res, 404, { error: 'no such result' }, cors);
        return;
      }
      const shared = url.pathname.match(/^\/s\/([A-Za-z0-9_-]{30,800})(\.png)?$/);
      if (req.method === 'GET' && shared) {
        const card = decodeRideCard(shared[1]);
        if (shared[2]) {
          if (!card) { json(res, 404, { error: 'not a ride link' }, cors); return; }
          // the link is the ride: the same link always makes the same picture
          const png = paintPng(CARD_GRID.w, CARD_GRID.h, CARD_GRID.px, (fill) => drawRideCard(fill, card));
          res.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length, 'cache-control': 'public, max-age=31536000, immutable' });
          res.end(png);
        } else {
          const page = ridePage(config, shared[1], card);
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=86400' });
          res.end(page);
        }
        return;
      }
      const room = url.pathname.match(/^\/r\/([A-Za-z0-9]{5,6})$/);
      if (req.method === 'GET' && room) {
        const code = room[1].toUpperCase();
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(previewPage(config, code, rooms.info(code)));
        return;
      }
      if (url.pathname.startsWith('/strava/') && !configured) {
        json(res, 503, { error: 'strava not configured on the server' }, cors);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/strava/login') {
        const back = allowedReturn(url.searchParams.get('return') ?? '', config);
        if (!back) { json(res, 400, { error: 'return url not allowed' }); return; }
        const nonce = url.searchParams.get('nonce') ?? '';
        if (nonce && !/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) { json(res, 400, { error: 'bad nonce' }); return; }
        const auth = new URL(`${config.stravaBase}/oauth/authorize`);
        auth.search = new URLSearchParams({
          client_id: config.clientId, response_type: 'code', approval_prompt: 'auto',
          scope: 'activity:write', redirect_uri: `${config.publicUrl}/strava/callback`, state: nonce ? `${nonce}.${back.href}` : back.href,
        }).toString();
        res.writeHead(302, { location: auth.href });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/strava/callback') {
        const state = loginState(url.searchParams.get('state') ?? '');
        const back = allowedReturn(state.url, config);
        if (!back) { json(res, 400, { error: 'return url not allowed' }); return; }
        back.hash = '';
        const code = url.searchParams.get('code');
        if (!code || !(url.searchParams.get('scope') ?? '').includes('activity:write')) {
          res.writeHead(302, { location: `${back.href}#strava-error=${encodeURIComponent(url.searchParams.get('error') ?? 'no upload permission')}` });
          res.end();
          return;
        }
        const r = await strava('/oauth/token', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code, grant_type: 'authorization_code' }),
        });
        const target = r.status === 200 ? `#strava=${b64url(JSON.stringify(tokens(r.body)))}${state.nonce ? `&state=${state.nonce}` : ''}` : '#strava-error=token';
        res.writeHead(302, { location: `${back.href}${target}` });
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/strava/refresh') {
        const body = JSON.parse((await readBody(req, 4096, hold)).toString() || '{}');
        if (!body.refresh_token) { json(res, 400, { error: 'refresh_token missing' }, cors); return; }
        const r = await strava('/oauth/token', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: body.refresh_token, grant_type: 'refresh_token' }),
        });
        json(res, r.status, r.status === 200 ? tokens(r.body) : r.body, cors);
        return;
      }
      const auth = req.headers.authorization;
      if (url.pathname.startsWith('/strava/upload') && !auth?.startsWith('Bearer ')) {
        json(res, 401, { error: 'bearer token missing' }, cors);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/strava/upload') {
        const data = await readBody(req, MAX_UPLOAD, hold);
        const type = url.searchParams.get('type') === 'tcx' ? 'tcx' : 'fit';
        const form = new FormData();
        form.set('file', new Blob([data]), `ride.${type}`);
        form.set('data_type', type);
        form.set('trainer', '1');
        form.set('name', (url.searchParams.get('name') ?? 'Zwoft ride').slice(0, 100));
        // a ride link (server/ride-card.mjs): its picture shows in the activity's link preview
        const card = url.searchParams.get('share') ?? '';
        form.set('description', `Ridden on Zwoft – pixel indoor cycling${decodeRideCard(card) ? `\nStats picture: ${config.publicUrl}/s/${card}` : ''}`);
        form.set('external_id', (url.searchParams.get('id') ?? '').slice(0, 64));
        const r = await strava('/api/v3/uploads', { method: 'POST', headers: { authorization: auth }, body: form });
        json(res, r.status, r.body, cors);
        return;
      }
      const status = url.pathname.match(/^\/strava\/upload\/(\d+)$/);
      if (req.method === 'GET' && status) {
        const r = await strava(`/api/v3/uploads/${status[1]}`, { headers: { authorization: auth } });
        json(res, r.status, r.body, cors);
        return;
      }
      json(res, 404, { error: 'not found' }, cors);
    } catch (error) {
      if (res.headersSent) { res.destroy(); console.error(error); return; }
      json(res, error.status ?? 500, { error: error.status ? error.message : 'server error' }, cors);
      if (!error.status) console.error(error);
    } finally {
      bodies -= held;
    }
  });

  server.on('upgrade', (req, socket) => {
    // node hands the socket over without a listener: a reset would end the process
    socket.on('error', () => socket.destroy());
    const origin = req.headers.origin;
    if (requestUrl(req)?.pathname !== '/rooms/ws' || (origin && !config.allowedOrigins.includes(origin))) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    if (conns.size >= MAX_CONNECTIONS) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    const conn = acceptWebSocket(req, socket);
    if (!conn) return;
    conns.add(conn);
    conn.on('close', () => conns.delete(conn));
    rooms.attach(conn);
  });
  const conns = new Set();
  const heartbeat = setInterval(() => {
    for (const conn of conns) {
      if (Date.now() - conn.lastSeen > PING_MS * 3) conn.close(1001);
      else conn.ping();
    }
  }, PING_MS);
  heartbeat.unref();
  // CRIT races: bots and referee, 5 times a second
  const races = setInterval(() => rooms.tick(), 200);
  races.unref();
  server.on('close', () => { clearInterval(heartbeat); clearInterval(races); for (const conn of conns) conn.close(1001); });
  server.rooms = rooms;
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  createServer(config).listen(config.port, '0.0.0.0', () => {
    console.log(`zwoft-api ${VERSION} on :${config.port}, strava ${config.clientId ? 'configured' : 'NOT configured'}`);
  });
}
