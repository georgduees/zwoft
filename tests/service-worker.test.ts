import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const SCOPE = 'https://zwoft.test/';
type Handler = (event: Record<string, unknown>) => void;

/** src/pwa/sw.js with these files, on a fake server and Cache Storage. */
function worker(version: string, files: string[], caches: Map<string, Map<string, Response>>, server: Map<string, string>, log: { url: string; cache?: string }[]) {
  const on: Record<string, Handler> = {};
  const keyOf = (r: string | { url: string }) => (typeof r === 'string' ? r : r.url);
  const api = {
    open: async (name: string) => {
      const c = caches.get(name) ?? caches.set(name, new Map()).get(name)!;
      return { put: async (r: string | { url: string }, res: Response) => { c.set(keyOf(r), res); } };
    },
    keys: async () => [...caches.keys()],
    delete: async (name: string) => caches.delete(name),
    match: async (r: string | { url: string }) => {
      for (const c of caches.values()) { const hit = c.get(keyOf(r)); if (hit) return hit.clone(); }
      return undefined;
    },
  };
  const fetch = async (r: string | { url: string; cache?: string }, init: { cache?: string } = {}) => {
    log.push({ url: keyOf(r).slice(SCOPE.length), cache: init.cache ?? (typeof r === 'string' ? undefined : r.cache) });
    const body = server.get(keyOf(r).slice(SCOPE.length));
    if (body === undefined) throw new TypeError('offline');
    return new Response(body);
  };
  const self = { addEventListener: (t: string, f: Handler) => { on[t] = f; }, registration: { scope: SCOPE }, location: new URL(SCOPE), skipWaiting: async () => {}, clients: { claim: async () => {} } };
  const source = fs.readFileSync(new URL('../src/pwa/sw.js', import.meta.url), 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files));
  vm.runInNewContext(source, { self, caches: api, fetch, URL, Response, Error });
  const run = async (type: string) => { let done: unknown; on[type]!({ waitUntil: (p: unknown) => { done = p; } }); await done; };
  return {
    install: async () => { await run('install'); await run('activate'); },
    get: async (path: string, cache = 'default') => {
      let answer: Promise<Response> | undefined;
      on.fetch!({ request: { method: 'GET', url: SCOPE + path, mode: 'cors', cache }, respondWith: (p: Promise<Response>) => { answer = p; } });
      return (await answer!).text();
    },
  };
}

describe('service worker', () => {
  it('takes an unchanged cart over from the last release and checks everything else with the server', async () => {
    const caches = new Map<string, Map<string, Response>>();
    const log: { url: string; cache?: string }[] = [];
    const server = new Map([['', 'page 1'], ['label.png', 'a'], ['cart/zwoft.0123456789.js', 'cart'], ['assets/main-abcdefgh.js', 'main 1'], ['assets/main-ijklmnop.js', 'main 2']]);
    await worker('1', ['./', 'label.png', 'cart/zwoft.0123456789.js', 'assets/main-abcdefgh.js'], caches, server, log).install();
    log.length = 0;
    server.set('label.png', 'b');
    const next = worker('2', ['./', 'label.png', 'cart/zwoft.0123456789.js', 'assets/main-ijklmnop.js'], caches, server, log);
    await next.install();
    expect(log).toEqual(expect.arrayContaining([{ url: '', cache: 'no-cache' }, { url: 'label.png', cache: 'no-cache' }, { url: 'assets/main-ijklmnop.js' }]));
    expect(log).toHaveLength(3);
    expect([...caches.keys()]).toEqual(['zwoft-2']);
    expect(await next.get('cart/zwoft.0123456789.js')).toBe('cart');
    expect(await next.get('label.png')).toBe('b');
  });

  it('gives the event schedule fresh, from the cache only offline', async () => {
    const server = new Map([['events.json', 'old']]);
    const sw = worker('1', ['events.json'], new Map(), server, []);
    await sw.install();
    server.set('events.json', 'new');
    expect(await sw.get('events.json', 'no-cache')).toBe('new');
    server.clear();
    expect(await sw.get('events.json', 'no-cache')).toBe('old');
  });
});
