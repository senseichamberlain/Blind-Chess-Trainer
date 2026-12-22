// Offline support. The app shell and engine are cached the first time they load;
// puzzle files are cached as you open them (and refreshed in the background);
// spoken moves from /api/tts are kept so they play offline too.
const VERSION = 'bct-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/favicon.png',
  '/engine/stockfish-19-lite-single.js', '/engine/stockfish-19-lite-single.wasm', '/data/index.json', '/data/any.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.allSettled(SHELL.map(u => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Lichess API calls go straight to the network

  // Pages: network first so updates show up, cached copy when offline.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { put('/index.html', r.clone()); return r; }).catch(() => caches.match('/index.html')));
    return;
  }
  // Built files (hashed names), engine, icons, fonts, spoken moves: cache first.
  if (/^\/(assets|engine|fonts|api\/tts)/.test(url.pathname) || /\.(png|woff2)$/.test(url.pathname)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok) put(req, r.clone()); return r; })));
    return;
  }
  // Puzzle data: cached copy right away, refreshed in the background.
  if (url.pathname.startsWith('/data/')) {
    e.respondWith(caches.match(req).then(hit => {
      const net = fetch(req).then(r => { if (r.ok) put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
  }
});

function put(key, res) { caches.open(VERSION).then(c => c.put(key, res)).catch(() => {}); }
