const CACHE_NAME = 'oxford5000-hig-pwa-v8';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './vendor/ts-fsrs.js',
  './fsrs-scheduler.js',
  './fsrs-config.json',
  './folder-tree.js',
  './ai-router.js',
  './anti-shelf-help.js',
  './french-abitur-data.js',
  './french-grammar.js',
  './feed-schema-data.js',
  './feed-recommender.js',
  './dopamine-feed.js',
  './daily-loop.js',
  './vocab-podcast.js',
  './backup-sync.js',
  './firebase-config.js',
  './abitur.js',
  './manifest.webmanifest',
  './data/folders.json',
  './data/vocab.json',
  './data/settings.json',
  './abitur-tasks.json',
  './icons/app-icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => Promise.allSettled(APP_SHELL.map((asset) => cache.add(asset))))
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

  const normalizedKey = `${url.origin}${url.pathname === '/' ? '/index.html' : url.pathname}`;
  const isSwScript = url.pathname.endsWith('/sw.js');
  const isNavigationOrShell =
    req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('/index.html') || isSwScript;

  if (isNavigationOrShell) {
    event.respondWith(
      (async () => {
        try {
          const networkRes = await fetch(req, { cache: 'no-cache' });
          if (networkRes && networkRes.ok && !isSwScript) {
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
    return;
  }

  let finishBackground;
  const backgroundDone = new Promise((resolve) => {
    finishBackground = resolve;
  });
  event.waitUntil(backgroundDone);

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = (await cache.match(normalizedKey)) || (await cache.match(req, { ignoreSearch: true }));
      const revalidate = fetch(req, { cache: 'no-cache' }).then((networkRes) => {
        if (networkRes && networkRes.ok) {
          return cache.put(normalizedKey, networkRes.clone()).then(() => networkRes);
        }
        return networkRes;
      });

      if (cached) {
        revalidate.catch(() => {}).finally(finishBackground);
        return cached;
      }

      try {
        return await revalidate;
      } catch {
        return new Response('Offline — bitte erneut verbinden', { status: 503 });
      } finally {
        finishBackground();
      }
    })()
  );
});
