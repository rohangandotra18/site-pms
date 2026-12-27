// Service worker: lets Site PMS open and show the last known data with no signal.
//
// - App files and data (/api/db, /api/auth/status, /api/weather): network first, falling back to
//   the last copy saved on this phone (marked with an X-From-Cache header so the app can say so).
//   A slow network gives up after a few seconds and uses the saved copy.
// - Photos and drawings (/files/…): saved once loaded; their names never change.
// - Changes (POST/PATCH/DELETE) are never cached here: the app queues site entries itself
//   (see js/offline.js) and sends them when the connection is back.

const VERSION = 'pms-v1';
const SHELL = `${VERSION}-shell`;
const DATA = `${VERSION}-data`;
const FILES = `${VERSION}-files`;
const DATA_PATHS = ['/api/db', '/api/auth/status', '/api/weather'];
const SHELL_FILES = ['/', '/css/app.css', '/js/app.js', '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Signing out clears saved project data from this phone.
self.addEventListener('message', (e) => {
  if (e.data === 'clear-data') e.waitUntil(Promise.all([caches.delete(DATA), caches.delete(FILES)]));
  // The page lists the app files it loaded (scripts, styles, icons) so they're saved for offline use
  // even when the first visit loaded them before this worker was in control.
  if (e.data?.type === 'precache') {
    const urls = (e.data.urls || []).filter((u) => new URL(u).origin === self.location.origin && !new URL(u).pathname.startsWith('/api/'));
    e.waitUntil(caches.open(SHELL).then((c) => Promise.all(urls.map((u) => c.match(u).then((hit) => hit || c.add(u).catch(() => {}))))));
  }
});

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

async function networkFirst(req, cacheName, { mark = false, timeout = 6000 } = {}) {
  const cache = await caches.open(cacheName);
  try {
    const res = await withTimeout(fetch(req), timeout);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: cacheName === SHELL });
    if (!hit) {
      if (req.mode === 'navigate') return (await caches.match('/')) || Response.error();
      throw err;
    }
    if (!mark) return hit;
    const headers = new Headers(hit.headers);
    headers.set('X-From-Cache', hit.headers.get('date') || 'saved');
    return new Response(await hit.blob(), { status: hit.status, headers });
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(FILES);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (DATA_PATHS.includes(url.pathname)) return e.respondWith(networkFirst(req, DATA, { mark: true }));
  if (url.pathname.startsWith('/api/')) return; // other API reads go straight to the network
  if (url.pathname.startsWith('/files/')) return e.respondWith(cacheFirst(req));
  e.respondWith(networkFirst(req, SHELL, { timeout: 4000 }));
});
