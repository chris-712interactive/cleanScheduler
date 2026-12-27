'use client';

import { useActionState, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  resendEmployeeInviteAction,
  revokeEmployeeInviteAction,
  type EmployeeInviteFormState,
} from './employeeInviteActions';
import styles from './employees.module.scss';

const initial: EmployeeInviteFormState = {};

export function PendingInviteActions({
  tenantSlug,
  token,
  inviteUrl,
}: {
  tenantSlug: string;
  token: string;
  inviteUrl: string;
}) {
  const [resendState, resendAction, resendPending] = useActionState(
    resendEmployeeInviteAction,
    initial,
  );
  const [revokeState, revokeAction, revokePending] = useActionState(
    revokeEmployeeInviteAction,
    initial,
  );
  const [copied, setCopied] = useState(false);
  useFeedbackToast([
    { error: resendState.error, success: resendState.success, pending: resendPending },
    { error: revokeState.error, success: revokeState.success, pending: revokePending },
  ]);

  return (
    <div className={styles.inviteActions}>
      <Button
        type="button"
        variant="secondary"
        onClick={async () => {
          await navigator.clipboard.writeText(inviteUrl);
          setCopied(true);
        }}
      >
        {copied ? 'Copied' : 'Copy invite link'}
      </Button>
      <form action={resendAction} className={styles.inviteActionForm}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <input type="hidden" name="token" value={token} />
        <Button type="submit" variant="secondary" disabled={resendPending || revokePending}>
          Resend
        </Button>
      </form>
      <form action={revokeAction} className={styles.inviteActionForm}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <input type="hidden" name="token" value={token} />
        <Button type="submit" variant="secondary" disabled={resendPending || revokePending}>
          Cancel
        </Button>
      </form>
    </div>
  );
}
