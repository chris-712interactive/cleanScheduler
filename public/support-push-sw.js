/* Closed-tab support alerts. Paths must stay aligned with lib/messaging/supportPushPaths.ts. */
/* The field schedule uses this same registration. A second worker at scope "/" would replace push. */
importScripts('/field-schedule-sw.js');

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safeSupportPath(path) {
  if (typeof path !== 'string' || !path || path.length > 180) return null;
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  if (path.includes('#') || path.includes('%')) return null;
  let url;
  try {
    url = new URL(path, self.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== self.location.origin) return null;
  const keys = [...url.searchParams.keys()];
  const threadId = url.searchParams.get('thread');
  const ticketId = url.searchParams.get('ticket');
  if (url.pathname === '/messages' && keys.length === 1 && THREAD_ID.test(threadId || ''))
    return path;
  if (url.pathname.indexOf('/messages/') === 0 && keys.length === 0) {
    var customerThreadId = url.pathname.slice('/messages/'.length);
    if (THREAD_ID.test(customerThreadId) && customerThreadId.indexOf('/') === -1) return path;
  }
  if (
    (url.pathname === '/settings/support' || url.pathname === '/support') &&
    keys.length === 1 &&
    THREAD_ID.test(ticketId || '')
  ) {
    return path;
  }
  return null;
}

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim().slice(0, 120)
      : 'New support message';
  const body = typeof payload.body === 'string' ? payload.body.slice(0, 240) : '';
  const path = safeSupportPath(payload.path) || '/';
  const tag = typeof payload.tag === 'string' && payload.tag ? payload.tag.slice(0, 80) : 'support';
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: '/favicon/web-app-manifest-192x192.png',
      data: { path },
    }),
  );
});

async function focusSupportThread(path) {
  const target = new URL(path, self.location.origin).href;
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const sameOrigin = clients.filter((client) => client.url.startsWith(self.location.origin));
  const existing = sameOrigin[0];
  if (existing) {
    await existing.focus();
    if (typeof existing.navigate === 'function') {
      try {
        await existing.navigate(target);
        return;
      } catch {
        existing.postMessage({ type: 'support-push-navigate', path });
        return;
      }
    }
    existing.postMessage({ type: 'support-push-navigate', path });
    return;
  }
  await self.clients.openWindow(target);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = safeSupportPath(event.notification.data && event.notification.data.path) || '/';
  event.waitUntil(focusSupportThread(path));
});
