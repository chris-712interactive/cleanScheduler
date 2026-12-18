'use client';

import { useEffect } from 'react';
import { clearFieldOfflineAfterAccessDenied } from '@/lib/schedule/fieldOfflineDb';

/** Inactive membership never reaches the tenant layout, so this page clears the device copy. */
export function FieldOfflineAccessDeniedCleanup({ tenantSlug }: { tenantSlug: string }) {
  useEffect(() => {
    void clearFieldOfflineAfterAccessDenied(tenantSlug);
  }, [tenantSlug]);
  return null;
}
