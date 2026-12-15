// Santer Workspace — Minimal Safe Network-Only Service Worker
// Fulfills installable PWA requirements on Android, iOS & Desktop Chrome/Edge
// WITHOUT ever caching HTML navigations, Next.js static chunks, API routes, or Supabase data.

const SW_VERSION = 'santer-workspace-pwa-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Clear any stale legacy caches so new deploys and live data are always fresh
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Completely bypass HTML navigations, Next.js build/data chunks, non-GET, API routes, and cross-origin/Supabase endpoints
  if (
    request.method !== 'GET' ||
    request.mode === 'navigate' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/_next/image') ||
    url.pathname.startsWith('/_next/data/') ||
    url.pathname.startsWith('/_next/webpack-hmr') ||
    url.pathname.startsWith('/api/') ||
    url.hostname.endsWith('supabase.co') ||
    url.hostname.includes('supabase.in')
  ) {
    return;
  }

  // Network-only passthrough for remaining static public assets (icons/logos)
  event.respondWith(fetch(request));
});
