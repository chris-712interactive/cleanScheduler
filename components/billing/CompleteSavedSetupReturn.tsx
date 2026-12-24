'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

export function CompleteSavedSetupReturn({
  complete,
}: {
  complete: (setupIntentId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const setupIntentId = params.get('setup_intent');
  const redirectStatus = params.get('redirect_status');

  useEffect(() => {
    if (!setupIntentId || redirectStatus === 'failed') return;
    let cancelled = false;
    void complete(setupIntentId).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.replace(window.location.pathname);
      router.refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [complete, redirectStatus, router, setupIntentId]);

  if (!error) return null;
  return <p>{error}</p>;
}
