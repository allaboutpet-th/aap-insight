/* Offline cache: the whole app is a handful of static files. Bump VERSION when they change
   (the Pages workflow stamps it with the commit). */
const VERSION = 'dev';
const CACHE = 'aap-insight-' + VERSION;
const FILES = ['./', 'index.html', 'app.css', 'manifest.webmanifest', 'js/app.js', 'js/parse.js', 'js/xlsx-io.js',
  'vendor/chart.umd.js', 'vendor/fflate.umd.js', 'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  'fonts/plex-thai-thai-400.woff2', 'fonts/plex-thai-thai-600.woff2', 'fonts/plex-thai-thai-700.woff2',
  'fonts/plex-thai-latin-400.woff2', 'fonts/plex-thai-latin-600.woff2', 'fonts/plex-thai-latin-700.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('aap-insight-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
/* cache first (works with no internet), refreshed in the background when online */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok && !req.url.endsWith('aap-insight-offline.html')) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
  }));
});
