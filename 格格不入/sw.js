const CACHE_NAME = 'blokus-math-game-v9';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './pieces.js',
  './engine.js',
  './ai.js',
  './online.js',
  './app.js',
  './manifest.json',
  './icon.svg',
  '../qr.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-first 策略：有網路/伺服器時優先抓取最新版本，離線時回退快取
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
