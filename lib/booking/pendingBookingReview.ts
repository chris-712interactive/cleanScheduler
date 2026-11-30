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

const DECLINE_REFUND_PENDING_ERROR =
  'The deposit refund is still processing, so this booking is still waiting. Try Decline again after it finishes.';

const DECLINE_SAVE_ERROR = 'This booking could not be marked declined. Try Decline again.';

const DECLINE_LOST_RACE_ERROR = 'This booking is no longer waiting for approval.';

type StripeReleaseOptions = { stripeAccount: string; idempotencyKey: string };

type SetupSnapshot = {
  status?: string;
  payment_method?: string | { id: string } | null;
};

export type DeclineStripe = {
  paymentIntents: {
    cancel: (
      id: string,
      params: Record<string, never>,
      options: StripeReleaseOptions,
    ) => Promise<unknown>;
  };
  refunds: {
    list: (
      params: { payment_intent: string; limit: number },
      options: { stripeAccount: string },
    ) => Promise<{ data?: Array<{ status?: string }> }>;
    create: (params: { payment_intent: string }, options: StripeReleaseOptions) => Promise<unknown>;
  };
  setupIntents: {
    retrieve: (
      id: string,
      params: Record<string, never>,
      options: { stripeAccount: string },
    ) => Promise<SetupSnapshot>;
    cancel: (
      id: string,
      params: Record<string, never>,
      options: StripeReleaseOptions,
    ) => Promise<unknown>;
  };
  paymentMethods: {
    detach: (
      id: string,
      params: Record<string, never>,
      options: StripeReleaseOptions,
    ) => Promise<unknown>;
  };
};

/** A new key on every Decline click. Stripe replays the first response for one key for about 24 hours. */
export function declineAttemptKey(attemptKey: string, bookingId: string, step: string): string {
  return `instant-booking-decline-${step}-${bookingId}-${attemptKey}`;
}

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

/** A previous attempt already refunded the deposit, canceled the hold, or detached the card. */
function releaseAlreadyFinished(error: unknown): boolean {
  const code = stripeErrorCode(error);
  if (code === 'charge_already_refunded' || code === 'resource_missing') return true;
  const message = stripeErrorMessage(error).toLowerCase();
  if (
    message.includes('was detached') ||
    message.includes('not attached') ||
    message.includes('previously used')
  ) {
    return true;
  }
  const alreadyCanceled =
    message.includes('status of canceled') ||
    message.includes('status of cancelled') ||
    message.includes('already canceled') ||
    message.includes('already cancelled');
  if (!alreadyCanceled) return false;
  return code === 'payment_intent_unexpected_state' || code === 'setup_intent_unexpected_state';
}

type RefundClearance = 'succeeded' | 'pending' | 'failed' | 'absent';

function refundClearance(result: unknown): RefundClearance {
  if (!result || typeof result !== 'object' || !('status' in result)) return 'absent';
  const record = result as { object?: unknown; status?: unknown };
  if (record.object != null && record.object !== 'refund') return 'absent';
  if (record.status === 'succeeded') return 'succeeded';
  if (record.status === 'pending') return 'pending';
  if (record.status === 'failed' || record.status === 'canceled' || record.status === 'cancelled') {
    return 'failed';
  }
  return 'absent';
}

async function releaseOrAlreadyDone(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    return releaseAlreadyFinished(error);
  }
}

function savedPaymentMethodId(stored: string | null, setup: SetupSnapshot): string | null {
  if (stored) return stored;
  const method = setup.payment_method;
  if (typeof method === 'string' && method.length > 0) return method;
  if (method && typeof method === 'object' && method.id) return method.id;
  return null;
}

const CANCELABLE_SETUP = new Set([
  'requires_payment_method',
  'requires_confirmation',
  'requires_action',
]);

/**
 * Refund or void the card before the booking is marked declined. A failure leaves
 * review_status pending so Decline can be submitted again. Each click uses a new
 * idempotency key. A second refund is skipped when Stripe already has a succeeded
 * refund for the charge. A pending refund is not treated as released.
 */
export async function declinePendingInstantBooking(
  admin: Admin,
  stripe: DeclineStripe | null,
  input: {
    tenantId: string;
    bookingId: string;
    connectAccountId: string | null;
    attemptKey: string;
  },
): Promise<{ error?: string }> {
  const { data: booking } = await admin
    .from('tenant_instant_bookings')
    .select(
      'id, visit_id, authorization_state, deposit_cents, stripe_payment_intent_id, deposit_refunded, stripe_setup_intent_id, stripe_payment_method_id, review_status, recurring_rule_id',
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
  const attemptKey = input.attemptKey.trim();
  if (!attemptKey) return { error: DECLINE_RELEASE_ERROR };
  let depositRefunded = booking.deposit_refunded;

  if (stripe && account && effects.cancelAuthorization && paymentIntentId) {
    const released = await releaseOrAlreadyDone(() =>
      stripe.paymentIntents.cancel(
        paymentIntentId,
        {},
        {
          stripeAccount: account,
          idempotencyKey: declineAttemptKey(attemptKey, booking.id, 'cancel-pi'),
        },
      ),
    );
    if (!released) return { error: DECLINE_RELEASE_ERROR };
  }

  if (stripe && account && effects.refundDeposit && paymentIntentId) {
    let listed: { data?: Array<{ status?: string }> };
    try {
      listed = await stripe.refunds.list(
        { payment_intent: paymentIntentId, limit: 100 },
        { stripeAccount: account },
      );
    } catch {
      return { error: DECLINE_RELEASE_ERROR };
    }
    const clearances = (listed.data ?? []).map((refund) => refundClearance(refund));
    if (clearances.includes('succeeded')) {
      depositRefunded = true;
    } else if (clearances.includes('pending')) {
      return { error: DECLINE_REFUND_PENDING_ERROR };
    } else {
      try {
        const created = await stripe.refunds.create(
          { payment_intent: paymentIntentId },
          {
            stripeAccount: account,
            idempotencyKey: declineAttemptKey(attemptKey, booking.id, 'refund'),
          },
        );
        const clearance = refundClearance(created);
        if (clearance === 'pending') return { error: DECLINE_REFUND_PENDING_ERROR };
        if (clearance === 'failed') return { error: DECLINE_RELEASE_ERROR };
      } catch (error) {
        if (!releaseAlreadyFinished(error)) return { error: DECLINE_RELEASE_ERROR };
      }
      depositRefunded = true;
      await admin
        .from('tenant_instant_bookings')
        .update({ deposit_refunded: true })
        .eq('id', booking.id)
        .eq('tenant_id', input.tenantId)
        .eq('review_status', 'pending_approval');
    }
  }

  if (stripe && account && effects.cancelSetup && setupIntentId) {
    let setup: SetupSnapshot;
    try {
      setup = await stripe.setupIntents.retrieve(setupIntentId, {}, { stripeAccount: account });
    } catch {
      return { error: DECLINE_RELEASE_ERROR };
    }
    const setupStatus = setup.status ?? '';
    if (CANCELABLE_SETUP.has(setupStatus)) {
      const released = await releaseOrAlreadyDone(() =>
        stripe.setupIntents.cancel(
          setupIntentId,
          {},
          {
            stripeAccount: account,
            idempotencyKey: declineAttemptKey(attemptKey, booking.id, 'cancel-setup'),
          },
        ),
      );
      if (!released) return { error: DECLINE_RELEASE_ERROR };
    } else if (setupStatus !== 'succeeded' && setupStatus !== 'canceled') {
      return { error: DECLINE_RELEASE_ERROR };
    } else {
      const paymentMethodId = savedPaymentMethodId(booking.stripe_payment_method_id, setup);
      if (paymentMethodId) {
        const detached = await releaseOrAlreadyDone(() =>
          stripe.paymentMethods.detach(
            paymentMethodId,
            {},
            {
              stripeAccount: account,
              idempotencyKey: declineAttemptKey(attemptKey, booking.id, 'detach-pm'),
            },
          ),
        );
        if (!detached) return { error: DECLINE_RELEASE_ERROR };
      }
    }
  }

  const { data: declinedRows, error: saveError } = await admin
    .from('tenant_instant_bookings')
    .update({
      status: 'cancelled',
      review_status: 'declined',
      deposit_refunded: depositRefunded,
      authorization_state: effects.cancelAuthorization ? 'cancelled' : booking.authorization_state,
    })
    .eq('id', booking.id)
    .eq('tenant_id', input.tenantId)
    .eq('review_status', 'pending_approval')
    .select('id');
  if (saveError) return { error: DECLINE_SAVE_ERROR };
  if (!declinedRows || declinedRows.length === 0) return { error: DECLINE_LOST_RACE_ERROR };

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

  await admin
    .from('tenant_booking_slot_locks')
    .delete()
    .eq('booking_id', booking.id)
    .eq('tenant_id', input.tenantId);
  return {};
}
