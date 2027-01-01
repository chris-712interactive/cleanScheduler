'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  pauseFoundingCardPaymentsAction,
  restoreFoundingCardPaymentsAction,
  setFoundingCardSwitchAction,
  verifyFoundingCardBusinessAction,
  type FoundingCardFormState,
} from '@/lib/admin/foundingCardActions';
import styles from './tenants.module.scss';

const initialState: FoundingCardFormState = {};

export function AdminFoundingCardPanel({
  tenantId,
  tenantSlug,
  marked,
  schemaMissing,
  state,
  verified,
  pauseReason,
  shutdownError,
  usageLabel,
}: {
  tenantId: string;
  tenantSlug: string;
  marked: boolean;
  schemaMissing: boolean;
  state: string;
  verified: boolean;
  pauseReason: string | null;
  shutdownError: string | null;
  usageLabel: string | null;
}) {
  const [verifyState, verifyAction, verifyPending] = useActionState(
    verifyFoundingCardBusinessAction,
    initialState,
  );
  const [switchState, switchAction, switchPending] = useActionState(
    setFoundingCardSwitchAction,
    initialState,
  );
  const [restoreState, restoreAction, restorePending] = useActionState(
    restoreFoundingCardPaymentsAction,
    initialState,
  );
  const [pauseState, pauseAction, pausePending] = useActionState(
    pauseFoundingCardPaymentsAction,
    initialState,
  );
  useFeedbackToast({
    error: verifyState.error ?? switchState.error ?? restoreState.error ?? pauseState.error,
    pending: verifyPending || switchPending || restorePending || pausePending,
  });

  if (!marked) return null;
  if (schemaMissing) {
    return (
      <p className={styles.hint}>
        Founding card payments need migration 0188. Cards stay off until that file is applied.
      </p>
    );
  }

  return (
    <div className={styles.riskForm}>
      <p className={styles.hint}>
        Founding free-month cards stay off until this workspace is verified and the switch is on.
        Current state: {state}. {verified ? 'Verified.' : 'Not verified.'}
      </p>
      {usageLabel ? <p className={styles.hint}>{usageLabel}</p> : null}
      {pauseReason ? <p className={styles.hint}>Paused: {pauseReason}</p> : null}
      {shutdownError ? (
        <p className={styles.hint}>Stripe shutdown is incomplete: {shutdownError}</p>
      ) : null}
      <form action={verifyAction}>
        <input type="hidden" name="tenant_id" value={tenantId} />
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <label className={styles.hint}>
          Checked items
          <input name="verification_items" defaultValue="sunbiz,listing,call,connect" />
        </label>
        <label className={styles.hint}>
          Note
          <input name="verification_note" />
        </label>
        <Button type="submit" variant="secondary" disabled={verifyPending}>
          {verifyPending ? 'Saving…' : 'Record verification'}
        </Button>
      </form>
      {state !== 'paused' ? (
        <form action={switchAction}>
          <input type="hidden" name="tenant_id" value={tenantId} />
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <input
            type="hidden"
            name="enabled"
            value={state === 'enabled' || state === 'converted' ? '0' : '1'}
          />
          <Button type="submit" variant="secondary" disabled={switchPending || !verified}>
            {state === 'enabled' || state === 'converted'
              ? 'Turn founding cards off'
              : 'Turn founding cards on'}
          </Button>
        </form>
      ) : (
        <form action={restoreAction}>
          <input type="hidden" name="tenant_id" value={tenantId} />
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <Button type="submit" variant="secondary" disabled={restorePending}>
            {restorePending ? 'Restoring…' : 'Restore card payments'}
          </Button>
        </form>
      )}
      {state === 'enabled' || state === 'converted' ? (
        <form action={pauseAction}>
          <input type="hidden" name="tenant_id" value={tenantId} />
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <Button type="submit" variant="secondary" disabled={pausePending}>
            {pausePending ? 'Pausing…' : 'Pause card payments'}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
