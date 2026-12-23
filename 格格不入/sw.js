const CACHE_NAME = 'blokus-math-game-v10';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=10',
  './pieces.js?v=10',
  './engine.js?v=10',
  './ai.js?v=10',
  './online.js?v=10',
  './app.js?v=10',
  './manifest.json',
  './icon.svg',
  '../qr.js?v=10'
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
