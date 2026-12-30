const CACHE_NAME = 'spredone-shell-v2';

// Install immediately so new updates activate without waiting
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

// Claim all open tabs & delete old caches immediately on update
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Network-First for HTML & app shell so GitHub/Netlify deploys appear automatically;
// Never intercept Firebase/Google APIs or external CDNs
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Always fetch sw.js & manifest.json fresh from network
  if (url.pathname === '/sw.js' || url.pathname === '/manifest.json') return;

  // Network-first for HTML pages & navigation (use req.url string so Chrome/Safari never throws on navigate Request + init)
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html' || url.pathname.startsWith('/apply')) {
    event.respondWith(
      fetch(req.url, { cache: 'no-store', credentials: 'same-origin' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req.url, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req.url).then((m) => m || caches.match(req)))
    );
    return;
  }

  // Cache-first with background refresh for local icons/assets
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const net = fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        }).catch(() => cached);
        return cached || net;
      })
    );
  }
});
