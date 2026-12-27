const CACHE = 'stork-shell-offline-v3';
const FALLBACK = '/offline.html';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // The host redirects /offline.html to /offline. Navigation requests cannot
    // use the redirected response directly, so cache a fresh, URL-less copy.
    const response = await fetch(FALLBACK, {cache: 'no-store', mode: 'same-origin'});
    if (!response.ok) throw Error('Offline page unavailable');
    const html = await response.text();
    if (!html.includes('id="offline-retry"')) throw Error('Unexpected offline page');
    const cache = await caches.open(CACHE);
    await cache.put(FALLBACK, new Response(html, {
      headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await caches.delete('stork-shell-spread-wing-v1');
    await caches.delete('stork-shell-offline-v2');
    await self.clients.claim();
  })());
});

// Bound both the connection wait and a stalled body. The root HTML is a
// small bootstrap document, so finish reading it before committing navigation.
async function fetchShell(request) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  request.signal.addEventListener('abort', abort, {once: true});
  const timer = setTimeout(abort, 6000);
  try {
    const response = await fetch(request, {cache: 'no-cache', signal: controller.signal});
    if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('text/html')) {
      return response;
    }
    const body = await response.arrayBuffer();
    const headers = new Headers(response.headers);
    // Fetch has already decoded compressed HTML.
    headers.delete('content-encoding');
    headers.delete('content-length');
    return new Response(body, {headers});
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', abort);
  }
}

async function navigate(request) {
  let response;
  // The page can receive "online" before the worker's network is usable.
  // Retry the shell GET once in this navigation. Reloading the fallback
  // itself could loop during a persistent outage.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 350));
    if (request.signal.aborted) break;
    try {
      response = await fetchShell(request);
      if (![502, 503, 504].includes(response.status)) return response;
    } catch {
      // A disconnected client has no server response.
    }
  }
  const cache = await caches.open(CACHE);
  return await cache.match(FALLBACK) || response || Response.error();
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && url.pathname === '/') {
    event.respondWith(navigate(request));
  }
});
