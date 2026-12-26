import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ZwoftApiConfig } from '../server/zwoft-api.mjs';

/** A fake Strava: OAuth token endpoint and uploads. */
const strava: { requests: { path: string; body: string; auth?: string }[] } = { requests: [] };
const fake = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks).toString('latin1');
  strava.requests.push({ path: req.url ?? '', body, auth: req.headers.authorization });
  res.setHeader('content-type', 'application/json');
  if (req.url === '/oauth/token') {
    const b = JSON.parse(body);
    if (b.client_secret !== 'secret') { res.statusCode = 401; res.end('{"message":"bad"}'); return; }
    res.end(JSON.stringify({ access_token: `at-${b.grant_type}`, refresh_token: 'rt', expires_at: 2000000000, athlete: { id: 7, firstname: 'Ana', email: 'x' } }));
  } else if (req.url === '/api/v3/uploads') {
    res.statusCode = 201;
    res.end(JSON.stringify({ id: 42, status: 'Your activity is still being processed.' }));
  } else if (req.url === '/api/v3/uploads/42') {
    res.end(JSON.stringify({ id: 42, activity_id: 99, status: 'Your activity is ready.' }));
  } else { res.statusCode = 404; res.end('{}'); }
});

let api: http.Server;
let base = '';
const config = (port: number): ZwoftApiConfig => ({
  port: 0, publicUrl: 'https://andor.uber.space/zwoft-api', clientId: '123', clientSecret: 'secret',
  stravaBase: `http://127.0.0.1:${port}`, allowedOrigins: ['https://www.duees.de', 'http://localhost:4173'],
});

beforeAll(async () => {
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  api = createServer(config((fake.address() as AddressInfo).port));
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
afterAll(() => { api.close(); fake.close(); });

describe('zwoft-api', () => {
  it('reports health and allows Zwoft origins only (CORS)', async () => {
    const ok = await fetch(`${base}/health`, { headers: { origin: 'https://www.duees.de' } });
    expect(await ok.json()).toMatchObject({ ok: true, strava: true });
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://www.duees.de');
    const other = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('redirects to Strava for upload permission and refuses foreign return urls', async () => {
    const r = await fetch(`${base}/strava/login?return=${encodeURIComponent('https://www.duees.de/zwoft/')}`, { redirect: 'manual' });
    expect(r.status).toBe(302);
    const to = new URL(r.headers.get('location') ?? '');
    expect(to.pathname).toBe('/oauth/authorize');
    expect(to.searchParams.get('scope')).toBe('activity:write');
    expect(to.searchParams.get('redirect_uri')).toBe('https://andor.uber.space/zwoft-api/strava/callback');
    expect(to.searchParams.get('state')).toBe('https://www.duees.de/zwoft/');
    const evil = await fetch(`${base}/strava/login?return=${encodeURIComponent('https://evil.example/')}`, { redirect: 'manual' });
    expect(evil.status).toBe(400);
  });

  it('exchanges the code and hands the tokens back in the fragment, without the email', async () => {
    const r = await fetch(`${base}/strava/callback?code=abc&scope=read,activity:write&state=${encodeURIComponent('https://www.duees.de/zwoft/#ROOM1')}`, { redirect: 'manual' });
    const to = new URL(r.headers.get('location') ?? '');
    expect(to.origin + to.pathname).toBe('https://www.duees.de/zwoft/');
    const tokens = JSON.parse(Buffer.from(to.hash.replace('#strava=', ''), 'base64url').toString());
    expect(tokens).toEqual({ access_token: 'at-authorization_code', refresh_token: 'rt', expires_at: 2000000000, athlete: { id: 7, firstname: 'Ana' } });
    const denied = await fetch(`${base}/strava/callback?error=access_denied&state=${encodeURIComponent('https://www.duees.de/zwoft/')}`, { redirect: 'manual' });
    expect(denied.headers.get('location')).toBe('https://www.duees.de/zwoft/#strava-error=access_denied');
  });

  it('carries the one-time number of the page through the sign-in', async () => {
    const nonce = '0123456789abcdef0123456789abcdef';
    const back = encodeURIComponent('https://www.duees.de/zwoft/');
    const r = await fetch(`${base}/strava/login?return=${back}&nonce=${nonce}`, { redirect: 'manual' });
    const state = new URL(r.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const done = await fetch(`${base}/strava/callback?code=abc&scope=activity:write&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
    expect(done.headers.get('location')).toMatch(new RegExp(`^https://www\\.duees\\.de/zwoft/#strava=[\\w-]+&state=${nonce}$`));
    expect((await fetch(`${base}/strava/login?return=${back}&nonce=short`, { redirect: 'manual' })).status).toBe(400);
    const evil = await fetch(`${base}/strava/callback?code=abc&scope=activity:write&state=${nonce}.${encodeURIComponent('https://evil.example/')}`, { redirect: 'manual' });
    expect(evil.status).toBe(400);
  });

  it('refreshes tokens', async () => {
    const r = await fetch(`${base}/strava/refresh`, { method: 'POST', body: JSON.stringify({ refresh_token: 'rt' }) });
    expect((await r.json()).access_token).toBe('at-refresh_token');
  });

  it('forwards a FIT upload as a trainer ride and reports its status', async () => {
    const fit = new Uint8Array([14, 0x20, 1, 2, 3]);
    const { encodeRideCard } = await import('../server/ride-card.mjs');
    const share = encodeRideCard({ startedAt: 0, title: 'X', durationS: 60, distanceM: 500, elevationM: 0, avgW: 100, maxW: 200, npW: 100, ftpW: 250, kj: 6, tss: 1, avgHr: 0, maxHr: 0, wkg: 1, power: [100], hr: [0], alt: [0] });
    const r = await fetch(`${base}/strava/upload?name=${encodeURIComponent('PIXEL PARK LOOP')}&id=ride-1&share=${share}`, {
      method: 'POST', body: fit, headers: { authorization: 'Bearer at', origin: 'https://www.duees.de' },
    });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ id: 42 });
    const sent = strava.requests.find((q) => q.path === '/api/v3/uploads');
    expect(sent?.auth).toBe('Bearer at');
    expect(sent?.body).toContain('name="data_type"\r\n\r\nfit');
    expect(sent?.body).toContain('name="trainer"\r\n\r\n1');
    expect(sent?.body).toContain('PIXEL PARK LOOP');
    expect(sent?.body).toContain(`Stats picture: https://andor.uber.space/zwoft-api/s/${share}`);
    const status = await fetch(`${base}/strava/upload/42`, { headers: { authorization: 'Bearer at' } });
    expect((await status.json()).activity_id).toBe(99);
    const anonymous = await fetch(`${base}/strava/upload`, { method: 'POST', body: fit });
    expect(anonymous.status).toBe(401);
  });

  it('answers 503 for Strava routes when not configured', async () => {
    const bare = createServer({ ...config(1), clientId: '', clientSecret: '' });
    await new Promise<void>((r) => bare.listen(0, '127.0.0.1', r));
    const r = await fetch(`http://127.0.0.1:${(bare.address() as AddressInfo).port}/strava/login?return=x`);
    expect(r.status).toBe(503);
    bare.close();
  });

  it('serves a ride link as a preview page with its picture', async () => {
    const { encodeRideCard } = await import('../server/ride-card.mjs');
    const data = encodeRideCard({ startedAt: Date.UTC(2026, 11, 6), title: 'Harbor Flats', durationS: 3700, distanceM: 30500, elevationM: 120, avgW: 210, maxW: 600, npW: 225, ftpW: 250, kj: 777, tss: 80, avgHr: 150, maxHr: 175, wkg: 2.8, power: [100, 200, 300], hr: [120, 140, 160], alt: [0, 10, 5] });
    const page = await fetch(`${base}/s/${data}`);
    const html = await page.text();
    expect(html).toContain('<meta property="og:title" content="HARBOR FLATS · 30.5 km · 1h01m · 210 W">');
    expect(html).toContain(`content="https://andor.uber.space/zwoft-api/s/${data}.png"`);
    expect(html).toContain(`ride.html#s=${data}`);
    const png = await fetch(`${base}/s/${data}.png`);
    expect(png.headers.get('content-type')).toBe('image/png');
    expect(png.headers.get('cache-control')).toContain('immutable');
    expect(Buffer.from(await png.arrayBuffer()).readUInt32BE(16)).toBe(1200);
    expect((await fetch(`${base}/s/${'A'.repeat(40)}.png`)).status).toBe(404);
    expect(await (await fetch(`${base}/s/${'A'.repeat(40)}`)).text()).toContain('og/zwoft.png');
  });
});
