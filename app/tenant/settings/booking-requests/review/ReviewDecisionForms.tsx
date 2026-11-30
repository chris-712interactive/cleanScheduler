'use client';

import { useActionState } from 'react';
import {
  approveInstantBookingAction,
  declineInstantBookingAction,
  type ReviewActionState,
} from '../reviewActions';

const initial: ReviewActionState = {};

export function ReviewDecisionForms({
  tenantSlug,
  bookingId,
}: {
  tenantSlug: string;
  bookingId: string;
}) {
  const [approved, approve, approvePending] = useActionState(approveInstantBookingAction, initial);
  const [declined, decline, declinePending] = useActionState(declineInstantBookingAction, initial);
  const error = approved.error ?? declined.error;

  return (
    <div>
      <form action={approve}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <input type="hidden" name="booking_id" value={bookingId} />
        <button type="submit" disabled={approvePending || declinePending}>
          {approvePending ? 'Approving…' : 'Approve visit'}
        </button>
      </form>
      <form action={decline}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <input type="hidden" name="booking_id" value={bookingId} />
        <button type="submit" disabled={approvePending || declinePending}>
          {declinePending ? 'Declining…' : 'Decline'}
        </button>
      </form>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
