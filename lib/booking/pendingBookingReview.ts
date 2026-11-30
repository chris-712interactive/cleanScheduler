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

export type DeclineStripe = {
  paymentIntents: {
    cancel: (
      id: string,
      params: Record<string, never>,
      options: { stripeAccount: string },
    ) => Promise<unknown>;
  };
  refunds: {
    create: (
      params: { payment_intent: string },
      options: { stripeAccount: string; idempotencyKey: string },
    ) => Promise<unknown>;
  };
  setupIntents: {
    cancel: (
      id: string,
      params: Record<string, never>,
      options: { stripeAccount: string },
    ) => Promise<unknown>;
  };
};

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

  if (effects.cancelVisit && booking.visit_id) {
    await admin
      .from('tenant_scheduled_visits')
      .update({ status: 'cancelled' })
      .eq('id', booking.visit_id)
      .eq('tenant_id', input.tenantId);
    if (booking.recurring_rule_id) {
      await admin
        .from('recurring_appointment_rules')
        .update({ is_active: false })
        .eq('id', booking.recurring_rule_id)
        .eq('tenant_id', input.tenantId);
    }
  }

  if (stripe && account && effects.cancelAuthorization && booking.stripe_payment_intent_id) {
    await stripe.paymentIntents
      .cancel(booking.stripe_payment_intent_id, {}, { stripeAccount: account })
      .catch(() => undefined);
  }
  let depositRefunded = booking.deposit_refunded;
  if (stripe && account && effects.refundDeposit && booking.stripe_payment_intent_id) {
    try {
      await stripe.refunds.create(
        { payment_intent: booking.stripe_payment_intent_id },
        {
          stripeAccount: account,
          idempotencyKey: `instant-booking-decline-refund-${booking.id}`,
        },
      );
      depositRefunded = true;
    } catch {
      depositRefunded = false;
    }
  }
  if (stripe && account && effects.cancelSetup && booking.stripe_setup_intent_id) {
    await stripe.setupIntents
      .cancel(booking.stripe_setup_intent_id, {}, { stripeAccount: account })
      .catch(() => undefined);
  }

  await admin
    .from('tenant_instant_bookings')
    .update({
      status: 'cancelled',
      review_status: 'declined',
      deposit_refunded: depositRefunded,
      authorization_state: effects.cancelAuthorization ? 'cancelled' : booking.authorization_state,
    })
    .eq('id', booking.id)
    .eq('tenant_id', input.tenantId);
  await admin
    .from('tenant_booking_slot_locks')
    .delete()
    .eq('booking_id', booking.id)
    .eq('tenant_id', input.tenantId);
  return {};
}
