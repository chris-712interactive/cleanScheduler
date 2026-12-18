'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { revokeTenantSupportAccessAction } from './supportAccessActions';
import styles from './support-settings.module.scss';

const initial: { error?: string } = {};

export function SupportAccessRevokeButton({ tenantSlug }: { tenantSlug: string }) {
  const [state, action, pending] = useActionState(revokeTenantSupportAccessAction, initial);
  return (
    <form action={action} className={styles.revokeRow}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <p className={styles.muted}>
        This ends any open support session and withdraws permission to enter.
      </p>
      {state.error ? (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="danger" size="lg" disabled={pending}>
        {pending ? 'Ending support access…' : 'End support access'}
      </Button>
    </form>
  );
}
