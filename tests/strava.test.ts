import { describe, expect, it } from 'vitest';
import { Strava } from '../src/platforms/strava';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const b64url = (s: string) => Buffer.from(s).toString('base64url');

describe('Strava client', () => {
  it('stores the tokens from the return fragment', () => {
    const s = new Strava('https://api', memory());
    expect(s.takeFromHash('')).toBeNull();
    const login = new URL(s.loginUrl('https://www.duees.de/zwoft/'));
    expect(login.origin + login.pathname).toBe('https://api/strava/login');
    expect(login.searchParams.get('return')).toBe('https://www.duees.de/zwoft/');
    const back = `#strava=${b64url(JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: 1 }))}&state=${login.searchParams.get('nonce')}`;
    expect(s.takeFromHash(back)).toBe('connected');
    expect(s.connected).toBe(true);
    expect(s.takeFromHash('#strava-error=access_denied')).toBe('access_denied');
    s.disconnect();
    s.takeFromHash(back); // each sign-in counts once
    expect(s.connected).toBe(false);
  });

  it('takes no account from a link this browser did not ask for', () => {
    const s = new Strava('https://api', memory());
    const foreign = `#strava=${b64url(JSON.stringify({ access_token: 'evil', refresh_token: 'evil', expires_at: 1 }))}`;
    expect(s.takeFromHash(foreign)).toMatch(/not started here/);
    s.loginUrl('https://www.duees.de/zwoft/');
    expect(s.takeFromHash(foreign)).toMatch(/not started here/);
    expect(s.takeFromHash(`${foreign}&state=0123456789abcdef`)).toMatch(/not started here/);
    expect(s.connected).toBe(false);
  });

  it('refreshes an expired token, uploads and waits for the activity', async () => {
    const storage = memory();
    storage.setItem('zwoft.strava', JSON.stringify({ access_token: 'old', refresh_token: 'r', expires_at: 1 }));
    const calls: string[] = [];
    let polls = 0;
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url} ${(init?.headers as Record<string, string> | undefined)?.authorization ?? ''}`.trim());
      if (url.endsWith('/strava/refresh')) return res(200, { access_token: 'new', refresh_token: 'r2', expires_at: 4e9 });
      if (url.includes('/strava/upload?')) return res(201, { id: 5, status: 'processing' });
      polls++;
      return res(200, polls < 2 ? { id: 5, status: 'processing' } : { id: 5, activity_id: 77, status: 'ready' });
    }) as typeof fetch;
    const s = new Strava('https://api', storage, fetcher, async () => {});
    const result = await s.upload(new Uint8Array([1, 2]), 'PIXEL PARK LOOP', 'ride-1');
    expect(result).toEqual({ status: 'ready', activityId: 77 });
    expect(calls[0]).toBe('POST https://api/strava/refresh');
    expect(calls[1]).toBe('POST https://api/strava/upload?name=PIXEL%20PARK%20LOOP&id=ride-1 Bearer new');
    expect(s.tokens?.refresh_token).toBe('r2');
  });

  it('reports Strava errors such as duplicates', async () => {
    const storage = memory();
    storage.setItem('zwoft.strava', JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: 4e9 }));
    const fetcher = (async (input: RequestInfo | URL) => (String(input).includes('?')
      ? res(201, { id: 5, status: 'processing' })
      : res(200, { id: 5, error: 'duplicate of activity 12', status: 'There was an error' }))) as typeof fetch;
    const s = new Strava('https://api', storage, fetcher, async () => {});
    expect(await s.upload(new Uint8Array([1]), 'x', 'y')).toEqual({ status: 'failed', error: 'duplicate of activity 12' });
  });
});
