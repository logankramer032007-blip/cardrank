// App shell for offline use. Market data has its own versioned cache (js/data.js).
const V = 'cardrank-app-2026-12-23k', SHELL = ['./', 'css/app.css?v=3', 'js/app.js?v=5', 'js/core.js', 'js/theme.js', 'js/data.js', 'js/store.js', 'js/graded.js?v=5', 'js/config.js?v=5', 'js/chart.js', 'js/scanner.js', 'js/worker.js', 'js/vision.js?v=4', 'vendor/archivo.woff2', 'icons/icon.svg', 'manifest.webmanifest']
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('cardrank-app-') && x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())))
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return
  if (u.hostname === 'assets.tcgdex.net') { // card pictures: saved once shown, oldest removed
    e.respondWith(caches.open('cardrank-img').then(async c => { const hit = await c.match(e.request); if (hit) return hit; const r = await fetch(e.request); if (r.ok && r.type !== 'opaque') { c.put(e.request, r.clone()); c.keys().then(k => { if (k.length > 600) k.slice(0, 100).forEach(x => c.delete(x)) }) } return r })); return }
  if (u.origin !== location.origin) return
  if (u.pathname.includes('/vendor/')) { e.respondWith(caches.match(e.request).then(h => h || fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(V).then(c => c.put(e.request, k)) } return r }))); return }
  // always ask the server, so an update never runs with old files kept by the browser
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const k = r.clone(); caches.open(V).then(c => c.put(e.request, k)) } return r }).catch(() => caches.match(e.request, { ignoreSearch: e.request.mode === 'navigate' }).then(h => h || (e.request.mode === 'navigate' ? caches.match('./') : Response.error()))))
})
