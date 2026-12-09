// TipNot Aşama 0 - Çevrimdışı uygulama kabuğu önbelleği (göreli yollar)
const CACHE_NAME = 'tipnot-asama0-v6';

const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icon.svg',
  './js/db.js',
  './js/opfs-worker.js',
  './js/audio-store.js',
  './js/metrics.js',
  './js/ink.js',
  './js/pdf-viewer.js',
  './js/recorder.js',
  './js/app.js',
];

// Onaylanınca eklenecek isteğe bağlı kütüphaneler (yoksa kurulumu bozmaz)
const OPTIONAL_ASSETS = [
  './vendor/pdfjs/pdf.mjs',
  './vendor/pdfjs/pdf.worker.mjs',
  './vendor/perfect-freehand.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(CORE_ASSETS);
    for (const url of OPTIONAL_ASSETS) {
      try {
        const res = await fetch(url);
        if (res && res.ok) {
          await cache.put(url, res);
        }
      } catch (_) {
        // Kütüphane henüz eklenmediyse sessizce geç
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Ağ öncelikli, çevrimdışıyken önbellekten sun
  event.respondWith((async () => {
    try {
      const networkRes = await fetch(req, { cache: 'no-cache' });
      if (networkRes && networkRes.ok) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(req, networkRes.clone()).catch(() => {});
      }
      return networkRes;
    } catch (_) {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;
      if (req.mode === 'navigate') {
        const fallback = await caches.match('./index.html');
        if (fallback) return fallback;
      }
      return new Response('Çevrimdışı ve önbellekte yok', { status: 503 });
    }
  })());
});
