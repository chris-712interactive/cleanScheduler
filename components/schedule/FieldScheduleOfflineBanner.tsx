'use client';

import { useEffect } from 'react';
import type { FieldOfflineSnapshot } from '@/lib/schedule/fieldOfflineCache';
import { persistBrowserFieldOfflineSnapshot } from '@/lib/schedule/fieldOfflineDb';
import { fieldOfflineStatus } from '@/lib/schedule/fieldOfflineStatus';
import { useOnlineStatus } from '@/lib/schedule/useOnlineStatus';
import styles from './fieldOfflineBanner.module.scss';

export function FieldScheduleOfflineBanner({
  snapshot,
  compact = false,
}: {
  snapshot: FieldOfflineSnapshot | null;
  compact?: boolean;
}) {
  const online = useOnlineStatus();

  useEffect(() => {
    if (!snapshot) return;
    let cancelled = false;
    void (async () => {
      for (let attempt = 0; attempt < 20 && !cancelled; attempt += 1) {
        const saved = await persistBrowserFieldOfflineSnapshot(snapshot);
        if (saved || cancelled) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [snapshot]);

  const status = fieldOfflineStatus({
    online,
    syncedAt: snapshot?.syncedAt ?? null,
    timeZone: snapshot?.timeZone,
  });

  return (
    <p
      id="field-offline-status"
      className={styles.banner}
      role="status"
      data-offline={online ? 'false' : 'true'}
      data-tone={status.tone}
      data-compact={compact && status.tone === 'saved' ? 'true' : undefined}
    >
      <strong>{status.title}</strong>
      {compact && status.tone === 'saved' ? null : <span>{status.detail}</span>}
    </p>
  );
}
