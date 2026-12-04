/* Service worker: aset statis cache-dulu + segarkan di latar; halaman jaringan-dulu dengan cadangan offline.
 * API Google Apps Script TIDAK PERNAH di-cache. Naikkan VERSI setiap rilis. */
const VERSI = 'ekalab-rab-2.0.2';
const ASET = ['./', 'index.html', 'css/app.css?v=2.0.2', 'js/config.js?v=2.0.2', 'js/logika-hitung.js?v=2.0.2', 'js/app.js?v=2.0.2', 'vendor/chart.umd.min.js', 'fonts/inter-latin-400-normal.woff2', 'fonts/inter-latin-500-normal.woff2', 'fonts/inter-latin-600-normal.woff2', 'fonts/inter-latin-700-normal.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSI).then((c) => c.addAll(ASET)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSI).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;          // GAS & CDN: lewati
  if (e.request.mode === 'navigate' || /config\.js$/.test(u.pathname)) {   // halaman & config.js: jaringan dulu (URL backend selalu terbaru)
    if (e.request.mode !== 'navigate') { e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(VERSI).then((ca) => ca.put(e.request, c)); return r; }).catch(() => caches.match(e.request))); return; }
    e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(VERSI).then((ca) => ca.put('index.html', c)); return r; }).catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then((hit) => {
    const jar = fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(VERSI).then((ca) => ca.put(e.request, c)); } return r; }).catch(() => hit);
    return hit || jar;
  }));
});
