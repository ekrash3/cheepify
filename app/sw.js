// Offline support for the installed web app. Bump VERSION when files change.
const VERSION = 'cheepify-v46';
const FILES = [
  './', 'index.html', 'privacy.html', 'credits.html', 'styles.css', 'manifest.webmanifest',
  'js/main.js', 'js/text.js', 'js/summary.js', 'js/discover.js', 'js/discover-ui.js', 'js/motion.js', 'data/sources.json', 'js/importers.js', 'js/pdf-layout.js', 'js/pdf-blocks.js', 'js/ocr-fix.js', 'data/words.bin', 'js/speak.js', 'js/store.js', 'js/library.js', 'js/library-fs.js', 'js/notebook.js', 'js/locked.js', 'js/sample.js', 'js/speech.js', 'js/kokoro-worker.js', 'js/voice-mix.js', 'js/mix-worker.js',
  'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'vendor/mammoth.browser.min.js', 'vendor/jszip.min.js', 'vendor/lame.min.js',
  'icons/icon-32.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Cross-origin isolation: GitHub Pages can't send these headers, so the service worker adds them
// to the app's own files. Isolated pages may use SharedArrayBuffer, which lets the Kokoro voice
// run on several threads (about twice as fast). The only cross-origin loads, the Kokoro library
// (jsDelivr) and the model (Hugging Face), are CORS requests, which isolation allows.
function isolate(r) {
  if (!r || r.type === 'opaque' || r.status === 0) return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
// App files: cache first, refreshed in the background. Everything else (model files, CDNs): network.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Safari won't let an isolated worker import modules from another site unless the service
  // worker hands them over itself: fetch the CDN files with CORS and pass them on.
  if (e.request.method === 'GET' && url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(fetch(e.request.url, { mode: 'cors', credentials: 'omit' }).then(r => {
      const h = new Headers(r.headers); h.set('Cross-Origin-Resource-Policy', 'cross-origin');
      return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
    }));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return isolate(hit || await net);
  }));
});
