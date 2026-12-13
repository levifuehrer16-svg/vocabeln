const CACHE_NAME = 'oxford5000-hig-pwa-v17';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './design-system.css',
  './app.js',
  './vendor/ts-fsrs.js',
  './fsrs-scheduler.js',
  './fsrs-optimizer.js',
  './fsrs-config.json',
  './sweet-spot.js',
  './folder-tree.js',
  './synonym-branches.js',
  './entitlement-service.js',
  './languages/registry.js',
  './packs/pack-loader.js',
  './packs/catalog.json',
  './gemini-client.js',
  './ai-router.js',
  './audio-engine.js',
  './anti-shelf-help.js',
  './french-abitur-data.js',
  './french-grammar.js',
  './feed-schema-data.js',
  './feed-recommender.js',
  './dopamine-feed.js',
  './daily-loop.js',
  './cross-translate.js',
  './vocab-calendar.js',
  './book-reader.js',
  './vocab-podcast.js',
  './backup-sync.js',
  './quick-share.js',
  './ux-assistant.js',
  './firebase-config.js',
  './abitur.js',
  './grammar-tracker.js',
  './grammar-dashboard.js',
  './learner-profile.js',
  './exam-plan.js',
  './exam-autopilot-ui.js',
  './oral-exam.js',
  './word-upgrade.js',
  './grammar-rules.json',
  './manifest.webmanifest',
  './data/folders.json',
  './data/vocab.json',
  './data/french-vocab.json',
  './data/settings.json',
  './abitur-tasks.json',
  './icons/app-icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './assets/icon-fixed.png',
  './assets/icon-variants/variant-1.jpg',
  './assets/icon-variants/variant-2.jpg',
  './assets/icon-variants/variant-3.jpg',
  './assets/icon-variants/variant-4.png',
  './assets/icon-variants/variant-5.png',
  './assets/icon-variants/variant-6.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(APP_SHELL.map((asset) => cache.add(new Request(asset, { cache: 'reload' }))))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    (async () => {
      const normalizedKey = `${url.origin}${url.pathname === '/' ? '/index.html' : url.pathname}`;
      try {
        const networkRes = await fetch(req, { cache: 'no-store' });
        if (networkRes && networkRes.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(normalizedKey, networkRes.clone());
        }
        return networkRes;
      } catch {
        const cache = await caches.open(CACHE_NAME);
        return (
          (await cache.match(normalizedKey)) ||
          (await cache.match(req, { ignoreSearch: true })) ||
          (req.mode === 'navigate' ? await cache.match('./index.html') : undefined) ||
          new Response('Offline — bitte erneut verbinden', { status: 503 })
        );
      }
    })()
  );
});
