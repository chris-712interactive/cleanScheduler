'use client';

import { useLayoutEffect } from 'react';
import {
  clearBrowserFieldOfflineSession,
  registerFieldScheduleServiceWorker,
  retainBrowserFieldOfflineSession,
} from '@/lib/schedule/fieldOfflineDb';

/**
 * Field employees keep one tenant/user snapshot and register the schedule
 * service worker. Any other workspace session deletes that cache.
 */
export function FieldOfflineSessionBoundary({
  tenantId,
  userId,
  fieldEmployee,
}: {
  tenantId: string;
  userId: string;
  fieldEmployee: boolean;
}) {
  useLayoutEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!fieldEmployee) {
        await clearBrowserFieldOfflineSession();
        return;
      }
      await retainBrowserFieldOfflineSession(tenantId, userId);
      if (!cancelled) await registerFieldScheduleServiceWorker();
    })();
    return () => {
      cancelled = true;
    };
  }, [tenantId, userId, fieldEmployee]);

  return null;
}
