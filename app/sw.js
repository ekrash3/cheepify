// Offline support for the installed web app. Bump VERSION when files change.
const VERSION = 'cheepify-v13';
const FILES = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/main.js', 'js/text.js', 'js/importers.js', 'js/pdf-layout.js', 'js/speak.js', 'js/store.js', 'js/library.js', 'js/library-fs.js', 'js/notebook.js', 'js/speech.js', 'js/kokoro-worker.js',
  'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'vendor/mammoth.browser.min.js', 'vendor/jszip.min.js', 'vendor/lame.min.js',
  'icons/icon-32.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// App files: cache first, refreshed in the background. Everything else (model files, CDNs): network.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
