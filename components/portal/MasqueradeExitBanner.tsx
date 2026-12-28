'use client';

import { useActionState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { endMasqueradeAction } from '@/lib/admin/masqueradeActions';
import { formatMasqueradeRemaining } from '@/lib/admin/masqueradeExit';
import styles from './MasqueradeExitBanner.module.scss';

const initial: { error?: string } = {};

export function MasqueradeExitBanner({
  tenantName,
  endsAt,
}: {
  tenantName: string;
  endsAt?: string | null;
}) {
  const [state, action, pending] = useActionState(endMasqueradeAction, initial);
  const remaining = formatMasqueradeRemaining(endsAt);
  const workspace = tenantName.trim() || 'this workspace';

  return (
    <form action={action} className={styles.form}>
      <ShieldAlert size={18} aria-hidden className={styles.icon} />
      <span className={styles.copy}>
        Support session in <strong>{workspace}</strong>
        {remaining ? ` · ${remaining}` : ''}. You are viewing this workspace as platform staff.
      </span>
      {state.error ? (
        <span className={styles.error} role="alert">
          {state.error}
        </span>
      ) : null}
      <Button type="submit" variant="secondary" size="sm" disabled={pending}>
        {pending ? 'Exiting…' : 'Exit to founder admin'}
      </Button>
    </form>
  );
}
