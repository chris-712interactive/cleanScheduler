'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import {
  invitePlatformSalesUserAction,
  resendPlatformSalesInviteAction,
  revokePlatformSalesInviteAction,
  type SalesInviteFormState,
} from '@/lib/admin/salesActions';
import styles from './settings.module.scss';

const INITIAL: SalesInviteFormState = {};

export function InviteSalesForm() {
  const [state, action, pending] = useActionState(invitePlatformSalesUserAction, INITIAL);

  return (
    <form action={action} noValidate>
      {state.error ? (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      ) : null}
      {state.success ? (
        <p className={styles.success} role="status">
          {state.success}
        </p>
      ) : null}
      {state.inviteUrl ? (
        <p className={styles.inviteLink}>
          <label htmlFor="sales-invite-url">Invite link</label>
          <Input id="sales-invite-url" readOnly value={state.inviteUrl} />
        </p>
      ) : null}
      <FormField label="Name" htmlFor="displayName" optional>
        <Input
          id="displayName"
          name="displayName"
          placeholder="Alex"
          defaultValue={state.displayName ?? ''}
        />
      </FormField>
      <FormField label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" required defaultValue={state.email ?? ''} />
      </FormField>
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? 'Sending…' : 'Send invite'}
      </Button>
    </form>
  );
}

export function PendingSalesInvites({
  invites,
}: {
  invites: Array<{ id: string; email: string; display_name: string; expires_at: string }>;
}) {
  const [resendState, resendAction, resendPending] = useActionState(
    resendPlatformSalesInviteAction,
    INITIAL,
  );
  const [revokeState, revokeAction, revokePending] = useActionState(
    revokePlatformSalesInviteAction,
    INITIAL,
  );
  const message =
    resendState.error || revokeState.error || resendState.success || revokeState.success;
  const inviteUrl = resendState.inviteUrl;

  return (
    <div>
      {message ? (
        <p
          className={resendState.error || revokeState.error ? styles.error : styles.success}
          role="status"
        >
          {message}
        </p>
      ) : null}
      {inviteUrl ? (
        <p className={styles.inviteLink}>
          <label htmlFor="sales-invite-resend-url">Invite link</label>
          <Input id="sales-invite-resend-url" readOnly value={inviteUrl} />
        </p>
      ) : null}
      {invites.length === 0 ? (
        <p className={styles.muted}>No pending invites.</p>
      ) : (
        <ul className={styles.inviteList}>
          {invites.map((invite) => (
            <li key={invite.id} className={styles.inviteRow}>
              <div>
                <strong>{invite.display_name}</strong>
                <span className={styles.muted}> {invite.email}</span>
              </div>
              <div className={styles.inviteActions}>
                <form action={resendAction}>
                  <input type="hidden" name="inviteId" value={invite.id} />
                  <Button type="submit" variant="secondary" disabled={resendPending}>
                    Resend
                  </Button>
                </form>
                <form action={revokeAction}>
                  <input type="hidden" name="inviteId" value={invite.id} />
                  <Button type="submit" variant="danger" disabled={revokePending}>
                    Revoke
                  </Button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
