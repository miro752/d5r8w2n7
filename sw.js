// Deep_Brk hors ligne : service worker (met tout en cache a la premiere ouverture, puis fonctionne sans internet)
const VERSION = 'deepbrk-hl-v8';
const CORE = ['./', 'index.html', 'style.css', 'main.js', 'board-ui.js', 'clock.js', 'engine-api.js', 'fastgame.js', 'game-state.js', 'game-storage.js', 'i18n.js',
  'move-input.js', 'search-manager.js', 'sound.js', 'tablebase-loader.js', 'turn-controller.js', 'opening-a822ebc72d1b.cbook', 'openings.txt',
  'manifest.json', 'icon-192.png', 'icon-512.png', 'favicon.ico', 'deepbrk.wasm', 'deepbrk-worker.js', 'data/tables.json', 'data/tables1.bin', 'data/tables2.bin', 'data/tables3.bin', 'data/reseau.bin'];
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    for (const u of CORE) { try { await c.add(u); } catch (err) { /* fichier absent : ignore */ } }
    self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k); await self.clients.claim(); })());
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith((async () => {
    const c = await caches.open(VERSION);
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    try { const r = await fetch(e.request); if (r && r.ok && new URL(e.request.url).origin === location.origin) c.put(e.request, r.clone()); return r; }
    catch (err) { const fb = await c.match('index.html'); return fb || Response.error(); }
  })());
});
