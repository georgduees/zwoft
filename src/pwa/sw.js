// Zwoft service worker (generated into dist/sw.js at build time with the
// version and the list of files). Keeps the whole game offline-ready:
// pages network-first (fresh after a release, cached when offline), all
// other files cache-first. A new release installs a new cache and drops
// the old one. Files named by their content (assets/, the cart) move over
// from the old cache instead of being downloaded again; all others are
// checked with the server, not taken from the browser's HTTP cache, which
// may still hold the last release's.

const CACHE = 'zwoft-__VERSION__';
const FILES = __FILES__;

const byContent = (file) => file.startsWith('assets/') || /^cart\/zwoft\.[0-9a-f]+\.js$/.test(file);

async function precache(cache, file) {
  const url = new URL(file, self.registration.scope).href;
  const kept = byContent(file) ? await caches.match(url) : undefined;
  const response = kept ?? await fetch(url, byContent(file) ? {} : { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  await cache.put(url, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => Promise.all(FILES.map((f) => precache(cache, f))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('zwoft-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((response) => {
      const copy = response.clone();
      if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, copy));
      return response;
    }).catch(async () => (await caches.match(request, { ignoreSearch: true, ignoreVary: true }))
      ?? (await caches.match(new URL('./', self.registration.scope).href))
      ?? Response.error()));
    return;
  }
  // asked for fresh (the event schedule): the cache only when offline
  if (request.cache === 'no-cache') {
    event.respondWith(fetch(request).catch(async () => (await caches.match(request, { ignoreSearch: true, ignoreVary: true })) ?? Response.error()));
    return;
  }
  event.respondWith(caches.match(request, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit ?? fetch(request)));
});
