/* global Response, caches, self, ServiceWorkerGlobalScope, module */
/**
 * Field-schedule service worker.
 * While the browser is online, document requests are not touched, so auth,
 * cookies, and server rendering stay on the normal path.
 * While offline, a navigation to /schedule or /schedule/{visit} is answered
 * with the static shell. That shell reads IndexedDB. API, auth, and other
 * pages are never handled. Personalized HTML is not cached.
 */
const SHELL_CACHE = 'cs-field-shell-v1';
const SHELL_ASSETS = ['/field-offline.html', '/field-offline.css', '/field-offline.js'];
const VISIT_PATH =
  /^\/schedule\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function csFieldSchedulePath(pathname) {
  return pathname === '/schedule' || VISIT_PATH.test(pathname);
}

function csFieldIsShellAsset(pathname) {
  return SHELL_ASSETS.includes(pathname);
}

function csFieldShouldServeShell(request, origin, online) {
  if (online !== false) return false;
  return csFieldShouldHandleNavigation(request, origin);
}

function csFieldShouldHandleNavigation(request, origin) {
  if (!request || request.method !== 'GET' || request.mode !== 'navigate') return false;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (url.origin !== origin) return false;
  if (url.pathname.startsWith('/api/')) return false;
  if (url.pathname.startsWith('/auth')) return false;
  if (url.pathname === '/sign-in' || url.pathname.startsWith('/sign-in/')) return false;
  return csFieldSchedulePath(url.pathname);
}

function csFieldInstall(event) {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
}

function csFieldActivate(event) {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('cs-field-') && key !== SHELL_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
}

function csFieldOnFetch(event) {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method === 'GET' &&
    url.origin === self.location.origin &&
    csFieldIsShellAsset(url.pathname)
  ) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const hit = await cache.match(url.pathname);
        if (hit) return hit;
        return fetch(request);
      }),
    );
    return;
  }
  if (!csFieldShouldServeShell(request, self.location.origin, self.navigator.onLine)) return;
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const shell = await cache.match('/field-offline.html');
      if (shell) return shell;
      return new Response('Schedule is unavailable offline.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }),
  );
}

if (
  typeof ServiceWorkerGlobalScope !== 'undefined' &&
  typeof self !== 'undefined' &&
  self instanceof ServiceWorkerGlobalScope
) {
  self.addEventListener('install', csFieldInstall);
  self.addEventListener('activate', csFieldActivate);
  self.addEventListener('fetch', csFieldOnFetch);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SHELL_CACHE,
    SHELL_ASSETS,
    csFieldIsShellAsset,
    csFieldShouldHandleNavigation,
    csFieldShouldServeShell,
  };
}
