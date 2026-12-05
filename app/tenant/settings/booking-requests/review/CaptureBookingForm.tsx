'use client';

import { useActionState } from 'react';
import {
  captureInstantBookingAction,
  type ReviewActionState,
} from '@/app/tenant/settings/booking-requests/reviewActions';

const initial: ReviewActionState = {};

export function CaptureBookingForm({
  tenantSlug,
  bookingId,
  label,
  chargeAttempt,
  blockedMessage,
}: {
  tenantSlug: string;
  bookingId: string;
  label: string;
  chargeAttempt: string;
  blockedMessage?: string | null;
}) {
  const [state, submit, pending] = useActionState(captureInstantBookingAction, initial);

  if (blockedMessage) {
    return <p role="alert">{blockedMessage}</p>;
  }

  return (
    <form action={submit}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="booking_id" value={bookingId} />
      <input type="hidden" name="charge_attempt" value={chargeAttempt} />
      <button type="submit" disabled={pending}>
        {pending ? 'Charging…' : label}
      </button>
      {state.error ? <p role="alert">{state.error}</p> : null}
    </form>
  );
}
