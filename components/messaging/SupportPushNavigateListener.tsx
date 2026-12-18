'use client';

import { useEffect } from 'react';
import { isSafeSupportPushPath } from '@/lib/messaging/supportPushPaths';

/** Focuses this tab on the support thread when a push notification is clicked. */
export function SupportPushNavigateListener() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    function onMessage(event: MessageEvent) {
      const data = event.data as { type?: string; path?: string } | null;
      if (!data || data.type !== 'support-push-navigate' || typeof data.path !== 'string') return;
      if (!isSafeSupportPushPath(data.path)) return;
      const here = `${window.location.pathname}${window.location.search}`;
      if (here === data.path) return;
      window.location.assign(data.path);
    }

    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);

  return null;
}
