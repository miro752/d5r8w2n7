// Deep_Brk hors ligne : service worker (met tout en cache a la premiere ouverture, puis fonctionne sans internet)
const VERSION = 'deepbrk-hl-v12';
// fichiers indispensables : si l'un manque, l'installation echoue et l'ancienne version reste en service
const MUST = ['./', 'index.html', 'style.css', 'main.js', 'board-ui.js', 'engine-api.js', 'game-state.js'];
const CORE = ['clock.js', 'fastgame.js', 'game-storage.js', 'i18n.js', 'move-input.js', 'search-manager.js', 'sound.js', 'tablebase-loader.js', 'turn-controller.js',
  'manifest.json', 'icon-192.png', 'icon-512.png', 'deepbrk.wasm', 'deepbrk-worker.js', 'data/tables.json'];
// gros fichiers : mis en cache ensuite (sinon au premier usage)
const BIG = ['opening-a822ebc72d1b.cbook', 'openings.txt', 'favicon.ico', 'data/tables1.bin', 'data/tables2.bin', 'data/tables3.bin'];
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await Promise.all(MUST.map((u) => c.add(new Request(u, { cache: 'reload' }))));
    for (const u of CORE) { try { await c.add(new Request(u, { cache: 'reload' })); } catch (err) { /* pris au premier usage */ } }
    self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    if (await c.match('index.html', { ignoreSearch: true })) { for (const k of await caches.keys()) if (k.startsWith('deepbrk-hl-') && k !== VERSION) await caches.delete(k); }   // seulement NOS anciens caches : les autres sites du meme domaine gardent les leurs
    await self.clients.claim();
    for (const u of BIG) { try { if (!(await c.match(u))) await c.add(u); } catch (err) { /* sera pris au premier usage */ } }
  })());
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith((async () => {
    const c = await caches.open(VERSION);
    let hit = await c.match(e.request, { ignoreSearch: true });
    if (!hit) hit = await caches.match(e.request, { ignoreSearch: true });   // ancienne version encore en cache
    if (hit) return hit;
    try { const r = await fetch(e.request); if (r && r.ok && new URL(e.request.url).origin === location.origin) c.put(e.request, r.clone()); return r; }
    catch (err) { const fb = (await c.match('index.html', { ignoreSearch: true })) || (await caches.match('index.html', { ignoreSearch: true })); return fb || Response.error(); }
  })());
});
