const SUPPORT_THREAD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Same-origin path a support push notification is allowed to open. */
export function isSafeSupportPushPath(path: string): boolean {
  if (!path || path.length > 180) return false;
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return false;
  if (path.includes('#') || path.includes('%')) return false;

  let url: URL;
  try {
    url = new URL(path, 'https://push.invalid');
  } catch {
    return false;
  }
  if (url.origin !== 'https://push.invalid') return false;
  if (url.username || url.password) return false;
  if (url.hash) return false;

  const threadId = url.searchParams.get('thread');
  const ticketId = url.searchParams.get('ticket');
  const keys = [...url.searchParams.keys()];

  if (
    url.pathname === '/messages' &&
    keys.length === 1 &&
    threadId &&
    SUPPORT_THREAD_ID.test(threadId)
  ) {
    return true;
  }
  if (url.pathname.startsWith('/messages/') && keys.length === 0) {
    const customerThreadId = url.pathname.slice('/messages/'.length);
    if (SUPPORT_THREAD_ID.test(customerThreadId) && !customerThreadId.includes('/')) {
      return true;
    }
  }
  if (
    (url.pathname === '/settings/support' || url.pathname === '/support') &&
    keys.length === 1 &&
    ticketId &&
    SUPPORT_THREAD_ID.test(ticketId)
  ) {
    return true;
  }
  return false;
}

export function customerThreadPushPath(threadId: string): string | null {
  const path = `/messages?thread=${threadId}`;
  return isSafeSupportPushPath(path) ? path : null;
}

export function customerPortalThreadPushPath(threadId: string): string | null {
  const path = `/messages/${threadId}`;
  return isSafeSupportPushPath(path) ? path : null;
}

export function tenantPlatformTicketPushPath(ticketId: string): string | null {
  const path = `/settings/support?ticket=${ticketId}`;
  return isSafeSupportPushPath(path) ? path : null;
}

export function adminPlatformTicketPushPath(ticketId: string): string | null {
  const path = `/support?ticket=${ticketId}`;
  return isSafeSupportPushPath(path) ? path : null;
}
