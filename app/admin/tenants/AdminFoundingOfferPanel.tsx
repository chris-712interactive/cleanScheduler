'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  markFoundingOfferAction,
  setFoundingThirtyDayTrialAction,
  unmarkFoundingOfferAction,
  type FoundingOfferFormState,
} from '@/lib/admin/foundingOfferActions';
import styles from './tenants.module.scss';

const initialState: FoundingOfferFormState = {};

export function AdminFoundingOfferPanel({
  tenantId,
  tenantSlug,
  marked,
  paid,
  reminderError,
  extraChargeAlert,
  schemaMissing,
  launchAward,
  slotCount,
}: {
  tenantId: string;
  tenantSlug: string;
  marked: boolean;
  paid: boolean;
  reminderError: string | null;
  extraChargeAlert: string | null;
  schemaMissing: boolean;
  launchAward: boolean;
  slotCount: number | null;
}) {
  const [markState, markAction, markPending] = useActionState(
    markFoundingOfferAction,
    initialState,
  );
  const [unmarkState, unmarkAction, unmarkPending] = useActionState(
    unmarkFoundingOfferAction,
    initialState,
  );
  const [trialState, trialAction, trialPending] = useActionState(
    setFoundingThirtyDayTrialAction,
    initialState,
  );
  useFeedbackToast({
    error: markState.error ?? unmarkState.error ?? trialState.error,
    pending: markPending || unmarkPending || trialPending,
  });

  if (schemaMissing) {
    return (
      <p className={styles.hint}>
        Founding offers need migration 0187. Existing billing is unchanged until that file is
        applied.
      </p>
    );
  }

  return (
    <div className={styles.riskForm}>
      <p className={styles.hint}>
        First 5 hand-picked workspaces. Marked {slotCount ?? '—'} of 5. Unmarking frees a slot only
        before any founding payment. A launch-program award cannot be combined with this offer.
      </p>
      {reminderError ? (
        <p className={styles.hint}>Reminder or lock email failed: {reminderError}</p>
      ) : null}
      {extraChargeAlert ? (
        <p className={styles.hint}>Extra founding charge needs a refund: {extraChargeAlert}</p>
      ) : null}
      {launchAward && !marked ? (
        <p className={styles.hint}>
          This workspace has a launch-program award and cannot be marked.
        </p>
      ) : null}
      {!marked ? (
        <form action={markAction}>
          <input type="hidden" name="tenant_id" value={tenantId} />
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <Button type="submit" variant="secondary" disabled={markPending || launchAward}>
            {markPending ? 'Marking…' : 'Mark as founding customer'}
          </Button>
        </form>
      ) : (
        <>
          <form action={trialAction}>
            <input type="hidden" name="tenant_id" value={tenantId} />
            <input type="hidden" name="tenant_slug" value={tenantSlug} />
            <Button type="submit" variant="secondary" disabled={trialPending}>
              {trialPending ? 'Updating…' : 'Set free month to 30 days from signup'}
            </Button>
          </form>
          {!paid ? (
            <form action={unmarkAction}>
              <input type="hidden" name="tenant_id" value={tenantId} />
              <input type="hidden" name="tenant_slug" value={tenantSlug} />
              <Button type="submit" variant="secondary" disabled={unmarkPending}>
                {unmarkPending ? 'Removing…' : 'Unmark founding offer'}
              </Button>
            </form>
          ) : (
            <p className={styles.hint}>A founding payment has started, so this mark stays.</p>
          )}
        </>
      )}
    </div>
  );
}
