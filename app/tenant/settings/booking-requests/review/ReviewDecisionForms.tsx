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
  refundFailedMessage,
  refundPendingMessage,
  hideApprove,
}: {
  tenantSlug: string;
  bookingId: string;
  refundFailedMessage: string | null;
  refundPendingMessage?: string | null;
  hideApprove?: boolean;
}) {
  const [approved, approve, approvePending] = useActionState(approveInstantBookingAction, initial);
  const [declined, decline, declinePending] = useActionState(declineInstantBookingAction, initial);
  const error = approved.error ?? declined.error;
  const refundFailed = Boolean(refundFailedMessage);
  const refundPending = Boolean(refundPendingMessage);
  const declineLabel = refundFailed ? 'Retry refund' : refundPending ? 'Check refund' : 'Decline';

  return (
    <div>
      {hideApprove || refundPending ? null : (
        <form action={approve}>
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <input type="hidden" name="booking_id" value={bookingId} />
          <button type="submit" disabled={approvePending || declinePending}>
            {approvePending ? 'Approving…' : 'Approve visit'}
          </button>
        </form>
      )}
      <form action={decline}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <input type="hidden" name="booking_id" value={bookingId} />
        <button type="submit" disabled={approvePending || declinePending}>
          {declinePending
            ? refundFailed
              ? 'Retrying refund…'
              : refundPending
                ? 'Checking refund…'
                : 'Declining…'
            : declineLabel}
        </button>
      </form>
      {error ? (
        <p role="alert">{error}</p>
      ) : refundFailedMessage ? (
        <p role="alert">{refundFailedMessage}</p>
      ) : refundPendingMessage ? (
        <p role="alert">{refundPendingMessage}</p>
      ) : null}
    </div>
  );
}
