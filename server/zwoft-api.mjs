// zwoft-api: the small server helper behind https://andor.uber.space/zwoft-api
// (Uberspace web backend with --remove-prefix -> paths arrive without it).
// Stateless on purpose: it keeps no tokens and no rides.
//
//   GET  /health                     -> {ok, version, strava}
//   GET  /strava/login?return=URL    -> redirect to Strava's consent page
//   GET  /strava/callback            -> exchanges the code, redirects back to
//                                       URL#strava=<base64url token json>
//   POST /strava/refresh             {refresh_token} -> fresh tokens
//   POST /strava/upload?name=&type=  body: FIT bytes, Authorization: Bearer
//                                       -> Strava upload status
//   GET  /strava/upload/:id          Authorization: Bearer -> upload status
//
// Config (environment or ~/zwoft-api/strava.env): STRAVA_CLIENT_ID,
// STRAVA_CLIENT_SECRET, PORT (3210), PUBLIC_URL, ALLOWED_ORIGINS
// (comma separated), STRAVA_BASE (tests).

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const VERSION = '0.1.0';
const MAX_UPLOAD = 25 * 1024 * 1024;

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
    clientId: merged.STRAVA_CLIENT_ID ?? '',
    clientSecret: merged.STRAVA_CLIENT_SECRET ?? '',
    stravaBase: (merged.STRAVA_BASE ?? 'https://www.strava.com').replace(/\/$/, ''),
    allowedOrigins: (merged.ALLOWED_ORIGINS ?? 'https://www.duees.de,http://localhost:5173,http://localhost:4173')
      .split(',').map((s) => s.trim()).filter(Boolean),
  };
}

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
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

const b64url = (s) => Buffer.from(s).toString('base64url');

/** Keeps only what the browser needs from Strava's token response. */
const tokens = (t) => ({
  access_token: t.access_token, refresh_token: t.refresh_token, expires_at: t.expires_at,
  athlete: t.athlete ? { id: t.athlete.id, firstname: t.athlete.firstname } : undefined,
});

export function createServer(config = loadConfig()) {
  const configured = Boolean(config.clientId && config.clientSecret);

  async function strava(pathname, init) {
    const response = await fetch(`${config.stravaBase}${pathname}`, init);
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { message: text.slice(0, 200) }; }
    return { status: response.status, body };
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const origin = req.headers.origin;
    const cors = origin && config.allowedOrigins.includes(origin)
      ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET,POST', 'access-control-allow-headers': 'authorization,content-type', 'access-control-max-age': '600' });
        res.end();
        return;
      }
      if (url.pathname === '/health') {
        json(res, 200, { ok: true, version: VERSION, strava: configured }, cors);
        return;
      }
      if (url.pathname.startsWith('/strava/') && !configured) {
        json(res, 503, { error: 'strava not configured on the server' }, cors);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/strava/login') {
        const back = allowedReturn(url.searchParams.get('return') ?? '', config);
        if (!back) { json(res, 400, { error: 'return url not allowed' }); return; }
        const auth = new URL(`${config.stravaBase}/oauth/authorize`);
        auth.search = new URLSearchParams({
          client_id: config.clientId, response_type: 'code', approval_prompt: 'auto',
          scope: 'activity:write', redirect_uri: `${config.publicUrl}/strava/callback`, state: back.href,
        }).toString();
        res.writeHead(302, { location: auth.href });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/strava/callback') {
        const back = allowedReturn(url.searchParams.get('state') ?? '', config);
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
        const target = r.status === 200 ? `#strava=${b64url(JSON.stringify(tokens(r.body)))}` : '#strava-error=token';
        res.writeHead(302, { location: `${back.href}${target}` });
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/strava/refresh') {
        const body = JSON.parse((await readBody(req, 4096)).toString() || '{}');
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
        const data = await readBody(req, MAX_UPLOAD);
        const type = url.searchParams.get('type') === 'tcx' ? 'tcx' : 'fit';
        const form = new FormData();
        form.set('file', new Blob([data]), `ride.${type}`);
        form.set('data_type', type);
        form.set('trainer', '1');
        form.set('name', (url.searchParams.get('name') ?? 'Zwoft ride').slice(0, 100));
        form.set('description', 'Ridden on Zwoft – pixel indoor cycling');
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
      json(res, error.status ?? 500, { error: error.status ? error.message : 'server error' }, cors);
      if (!error.status) console.error(error);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  createServer(config).listen(config.port, '0.0.0.0', () => {
    console.log(`zwoft-api ${VERSION} on :${config.port}, strava ${config.clientId ? 'configured' : 'NOT configured'}`);
  });
}
