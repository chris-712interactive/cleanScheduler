import type { SupabaseClient } from '@supabase/supabase-js';
import {
  attachBookingCustomer,
  finalizeInstantBookingRecord,
} from '@/lib/booking/confirmInstantBooking';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

export type DeclineEffects = {
  cancelVisit: boolean;
  cancelAuthorization: boolean;
  refundDeposit: boolean;
  cancelSetup: boolean;
};

/** What a decline must undo. A visit is cancelled when one exists. An uncaptured hold is voided. A captured deposit is refunded. */
export function declineEffects(input: {
  visitId: string | null;
  authorizationState: string;
  depositCents: number;
  paymentIntentId: string | null;
  depositRefunded: boolean;
  setupIntentId: string | null;
}): DeclineEffects {
  const uncapturedHold =
    input.authorizationState === 'authorized' && Boolean(input.paymentIntentId);
  const capturedDeposit =
    input.depositCents > 0 &&
    Boolean(input.paymentIntentId) &&
    !input.depositRefunded &&
    input.authorizationState !== 'authorized';
  return {
    cancelVisit: Boolean(input.visitId),
    cancelAuthorization: uncapturedHold,
    refundDeposit: capturedDeposit,
    cancelSetup: Boolean(input.setupIntentId),
  };
}

async function keepSlotUntilVisit(
  admin: Admin,
  tenantId: string,
  bookingId: string,
  startsAt: string,
): Promise<void> {
  await admin
    .from('tenant_instant_bookings')
    .update({ review_status: 'pending_approval', hold_expires_at: startsAt })
    .eq('id', bookingId)
    .eq('tenant_id', tenantId);
  await admin
    .from('tenant_booking_slot_locks')
    .update({ expires_at: startsAt })
    .eq('booking_id', bookingId)
    .eq('tenant_id', tenantId);
}

/**
 * Attach the customer and property, then create the visit. review_status stays
 * pending_approval until finalize succeeds, and the slot lock is left in place
 * for finalize to release.
 */
export async function approvePendingInstantBooking(
  admin: Admin,
  input: { tenantId: string; bookingId: string },
  ports: {
    attach?: typeof attachBookingCustomer;
    finalize?: typeof finalizeInstantBookingRecord;
  } = {},
): Promise<{ visitId: string } | { error: string }> {
  const attach = ports.attach ?? attachBookingCustomer;
  const finalize = ports.finalize ?? finalizeInstantBookingRecord;
  const { data: booking } = await admin
    .from('tenant_instant_bookings')
    .select('id, status, review_status, starts_at')
    .eq('id', input.bookingId)
    .eq('tenant_id', input.tenantId)
    .maybeSingle();
  if (!booking || booking.review_status !== 'pending_approval' || booking.status !== 'hold') {
    return { error: 'This booking is not waiting for approval.' };
  }

  await keepSlotUntilVisit(admin, input.tenantId, booking.id, booking.starts_at);

  const attached = await attach(admin, input.tenantId, booking.id);
  if ('error' in attached) {
    await keepSlotUntilVisit(admin, input.tenantId, booking.id, booking.starts_at);
    return { error: attached.error };
  }

  const finalized = await finalize(admin, input.tenantId, booking.id);
  if ('error' in finalized) {
    await keepSlotUntilVisit(admin, input.tenantId, booking.id, booking.starts_at);
    return { error: finalized.error };
  }

  await admin
    .from('tenant_instant_bookings')
    .update({ review_status: 'approved' })
    .eq('id', booking.id)
    .eq('tenant_id', input.tenantId)
    .eq('status', 'confirmed');

  return { visitId: finalized.visitId };
}

export async function extendHoldForApproval(
  admin: Admin,
  input: { tenantId: string; bookingId: string; startsAt: string },
): Promise<void> {
  await keepSlotUntilVisit(admin, input.tenantId, input.bookingId, input.startsAt);
}

const DECLINE_RELEASE_ERROR =
  'The deposit or card hold could not be released, so this booking is still waiting. Try Decline again.';

const DECLINE_SAVE_ERROR = 'This booking could not be marked declined. Try Decline again.';

type StripeReleaseOptions = { stripeAccount: string; idempotencyKey: string };

export type DeclineStripe = {
  paymentIntents: {
    cancel: (
      id: string,
      params: Record<string, never>,
      options: StripeReleaseOptions,
    ) => Promise<unknown>;
  };
  refunds: {
    create: (params: { payment_intent: string }, options: StripeReleaseOptions) => Promise<unknown>;
  };
  setupIntents: {
    cancel: (
      id: string,
      params: Record<string, never>,
      options: StripeReleaseOptions,
    ) => Promise<unknown>;
  };
};

function stripeErrorCode(error: unknown): string {
  if (typeof error === 'object' && error && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return '';
}

function stripeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (
    typeof error === 'object' &&
    error &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }
  return '';
}

/** A previous attempt already refunded the deposit or canceled the hold. */
function releaseAlreadyFinished(error: unknown): boolean {
  const code = stripeErrorCode(error);
  if (code === 'charge_already_refunded') return true;
  const message = stripeErrorMessage(error).toLowerCase();
  const alreadyCanceled =
    message.includes('status of canceled') ||
    message.includes('status of cancelled') ||
    message.includes('already canceled') ||
    message.includes('already cancelled');
  if (!alreadyCanceled) return false;
  return code === 'payment_intent_unexpected_state' || code === 'setup_intent_unexpected_state';
}

function refundDidNotClear(result: unknown): boolean {
  if (!result || typeof result !== 'object' || !('status' in result)) return false;
  const record = result as { object?: unknown; status?: unknown };
  if (record.object !== 'refund') return false;
  return (
    record.status === 'failed' || record.status === 'canceled' || record.status === 'cancelled'
  );
}

async function releaseOrAlreadyDone(run: () => Promise<unknown>): Promise<boolean> {
  try {
    const result = await run();
    return !refundDidNotClear(result);
  } catch (error) {
    return releaseAlreadyFinished(error);
  }
}

/**
 * Refund or void the card before the booking is marked declined. A failure leaves
 * review_status pending so Decline can be submitted again. Refunds, hold cancels,
 * and setup cancels each use one idempotency key per booking.
 */
export async function declinePendingInstantBooking(
  admin: Admin,
  stripe: DeclineStripe | null,
  input: { tenantId: string; bookingId: string; connectAccountId: string | null },
): Promise<{ error?: string }> {
  const { data: booking } = await admin
    .from('tenant_instant_bookings')
    .select(
      'id, visit_id, authorization_state, deposit_cents, stripe_payment_intent_id, deposit_refunded, stripe_setup_intent_id, review_status, recurring_rule_id',
    )
    .eq('id', input.bookingId)
    .eq('tenant_id', input.tenantId)
    .eq('review_status', 'pending_approval')
    .maybeSingle();
  if (!booking) return { error: 'This booking is not waiting for approval.' };

  const effects = declineEffects({
    visitId: booking.visit_id,
    authorizationState: booking.authorization_state,
    depositCents: booking.deposit_cents,
    paymentIntentId: booking.stripe_payment_intent_id,
    depositRefunded: booking.deposit_refunded,
    setupIntentId: booking.stripe_setup_intent_id,
  });
  const account = input.connectAccountId;
  const needsMoney = effects.cancelAuthorization || effects.refundDeposit || effects.cancelSetup;
  if (needsMoney && (!stripe || !account)) return { error: DECLINE_RELEASE_ERROR };

  const paymentIntentId = booking.stripe_payment_intent_id;
  const setupIntentId = booking.stripe_setup_intent_id;
  let depositRefunded = booking.deposit_refunded;

  if (stripe && account && effects.cancelAuthorization && paymentIntentId) {
    const released = await releaseOrAlreadyDone(() =>
      stripe.paymentIntents.cancel(
        paymentIntentId,
        {},
        {
          stripeAccount: account,
          idempotencyKey: `instant-booking-decline-cancel-pi-${booking.id}`,
        },
      ),
    );
    if (!released) return { error: DECLINE_RELEASE_ERROR };
  }

  if (stripe && account && effects.refundDeposit && paymentIntentId) {
    const released = await releaseOrAlreadyDone(() =>
      stripe.refunds.create(
        { payment_intent: paymentIntentId },
        {
          stripeAccount: account,
          idempotencyKey: `instant-booking-decline-refund-${booking.id}`,
        },
      ),
    );
    if (!released) return { error: DECLINE_RELEASE_ERROR };
    depositRefunded = true;
    await admin
      .from('tenant_instant_bookings')
      .update({ deposit_refunded: true })
      .eq('id', booking.id)
      .eq('tenant_id', input.tenantId)
      .eq('review_status', 'pending_approval');
  }

  if (stripe && account && effects.cancelSetup && setupIntentId) {
    const released = await releaseOrAlreadyDone(() =>
      stripe.setupIntents.cancel(
        setupIntentId,
        {},
        {
          stripeAccount: account,
          idempotencyKey: `instant-booking-decline-cancel-setup-${booking.id}`,
        },
      ),
    );
    if (!released) return { error: DECLINE_RELEASE_ERROR };
  }

  if (effects.cancelVisit && booking.visit_id) {
    const { error: visitError } = await admin
      .from('tenant_scheduled_visits')
      .update({ status: 'cancelled' })
      .eq('id', booking.visit_id)
      .eq('tenant_id', input.tenantId);
    if (visitError) return { error: DECLINE_SAVE_ERROR };
    if (booking.recurring_rule_id) {
      const { error: ruleError } = await admin
        .from('recurring_appointment_rules')
        .update({ is_active: false })
        .eq('id', booking.recurring_rule_id)
        .eq('tenant_id', input.tenantId);
      if (ruleError) return { error: DECLINE_SAVE_ERROR };
    }
  }

  const { error: saveError } = await admin
    .from('tenant_instant_bookings')
    .update({
      status: 'cancelled',
      review_status: 'declined',
      deposit_refunded: depositRefunded,
      authorization_state: effects.cancelAuthorization ? 'cancelled' : booking.authorization_state,
    })
    .eq('id', booking.id)
    .eq('tenant_id', input.tenantId)
    .eq('review_status', 'pending_approval');
  if (saveError) return { error: DECLINE_SAVE_ERROR };

  await admin
    .from('tenant_booking_slot_locks')
    .delete()
    .eq('booking_id', booking.id)
    .eq('tenant_id', input.tenantId);
  return {};
}
