import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DECLINED_BOOKING_CAPTURE_MESSAGE,
  DEPOSIT_REFUND_FAILED_MESSAGE,
  type QuoteCapturePlan,
} from '@/lib/booking/bookingSafeguards';
import {
  attachBookingCustomer,
  finalizeInstantBookingRecord,
} from '@/lib/booking/confirmInstantBooking';
import {
  executeQuoteCapture,
  type CaptureResult,
  type QuoteStripe,
} from '@/lib/booking/quoteCapture';
import { notifyVisitCancelled } from '@/lib/schedule/notifyVisitCancellation';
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

/** Matches claim_instant_booking_review: now() - interval '10 minutes'. */
export const REVIEW_CLAIM_TTL_MS = 10 * 60 * 1000;

export const REVIEW_IN_PROGRESS_MESSAGE =
  'This booking is being processed. Try again in a few minutes.';

export function reviewClaimIsActive(claimedAt: string | null | undefined, nowMs: number): boolean {
  if (!claimedAt) return false;
  const at = Date.parse(claimedAt);
  if (!Number.isFinite(at)) return false;
  return nowMs - at < REVIEW_CLAIM_TTL_MS;
}

type ReviewActor = 'approve' | 'decline' | 'capture';

type ReviewClaim =
  { ok: true; claimedAt: string } | { ok: false; reason: 'in_progress' | 'not_pending' | 'error' };

function readClaimPayload(data: unknown): {
  claimed?: boolean;
  reason?: string;
  review_claimed_at?: string;
} {
  if (!data || typeof data !== 'object') return {};
  return data as { claimed?: boolean; reason?: string; review_claimed_at?: string };
}

/**
 * One conditional update inside claim_instant_booking_review. The database clock
 * decides whether an existing claim has expired. notified_at is not used.
 */
async function claimPendingReview(
  admin: Admin,
  tenantId: string,
  bookingId: string,
  actor: ReviewActor,
): Promise<ReviewClaim> {
  const { data, error } = await admin.rpc('claim_instant_booking_review', {
    p_booking_id: bookingId,
    p_tenant_id: tenantId,
    p_actor: actor,
  });
  if (error) return { ok: false, reason: 'error' };
  const payload = readClaimPayload(data);
  if (payload.claimed && payload.review_claimed_at) {
    return { ok: true, claimedAt: payload.review_claimed_at };
  }
  if (payload.reason === 'in_progress') return { ok: false, reason: 'in_progress' };
  return { ok: false, reason: 'not_pending' };
}

async function releaseReviewClaim(
  admin: Admin,
  tenantId: string,
  bookingId: string,
  actor: ReviewActor,
  claimAt: string,
): Promise<void> {
  await admin
    .from('tenant_instant_bookings')
    .update({ review_claimed_at: null, review_claimed_by: null })
    .eq('id', bookingId)
    .eq('tenant_id', tenantId)
    .eq('review_status', 'pending_approval')
    .eq('review_claimed_by', actor)
    .eq('review_claimed_at', claimAt);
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
    .select('id, status, review_status, starts_at, visit_id')
    .eq('id', input.bookingId)
    .eq('tenant_id', input.tenantId)
    .maybeSingle();
  if (!booking) return { error: 'This booking is not waiting for approval.' };
  if (booking.status === 'confirmed' && booking.visit_id) {
    if (booking.review_status === 'pending_approval' || booking.review_status === 'approved') {
      await admin
        .from('tenant_instant_bookings')
        .update({ review_status: 'approved', review_claimed_at: null, review_claimed_by: null })
        .eq('id', booking.id)
        .eq('tenant_id', input.tenantId)
        .eq('status', 'confirmed');
      return { visitId: booking.visit_id };
    }
  }
  if (booking.review_status !== 'pending_approval' || booking.status !== 'hold') {
    return { error: 'This booking is not waiting for approval.' };
  }

  const claimed = await claimPendingReview(admin, input.tenantId, booking.id, 'approve');
  if (!claimed.ok) {
    return {
      error:
        claimed.reason === 'in_progress'
          ? REVIEW_IN_PROGRESS_MESSAGE
          : 'This booking is not waiting for approval.',
    };
  }
  const claimAt = claimed.claimedAt;
  await keepSlotUntilVisit(admin, input.tenantId, booking.id, booking.starts_at);

  const attached = await attach(admin, input.tenantId, booking.id);
  if ('error' in attached) {
    await releaseReviewClaim(admin, input.tenantId, booking.id, 'approve', claimAt);
    await keepSlotUntilVisit(admin, input.tenantId, booking.id, booking.starts_at);
    return { error: attached.error };
  }

  const finalized = await finalize(admin, input.tenantId, booking.id);
  if ('error' in finalized) {
    await releaseReviewClaim(admin, input.tenantId, booking.id, 'approve', claimAt);
    await keepSlotUntilVisit(admin, input.tenantId, booking.id, booking.starts_at);
    return { error: finalized.error };
  }

  await admin
    .from('tenant_instant_bookings')
    .update({ review_status: 'approved', review_claimed_at: null, review_claimed_by: null })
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

export const DEPOSIT_REFUND_PENDING_MESSAGE =
  'The deposit refund is still processing, so this booking is still waiting. Try Decline again after it finishes.';

const DECLINE_REFUND_PENDING_ERROR = DEPOSIT_REFUND_PENDING_MESSAGE;

const DECLINE_REFUND_FAILED_ERROR = DEPOSIT_REFUND_FAILED_MESSAGE;

const DECLINE_SAVE_ERROR = 'This booking could not be marked declined. Try Decline again.';

type StripeReleaseOptions = { stripeAccount: string; idempotencyKey: string };

type SetupSnapshot = {
  status?: string;
  payment_method?: string | { id: string } | null;
};

export type ListedRefund = { status?: string; amount?: number; object?: string };

export type DeclineStripe = {
  paymentIntents: {
    cancel: (
      id: string,
      params: Record<string, never>,
      options: StripeReleaseOptions,
    ) => Promise<unknown>;
    retrieve?: (
      id: string,
      params: Record<string, never>,
      options: { stripeAccount: string },
    ) => Promise<{ amount_received?: number }>;
  };
  refunds: {
    list: (
      params: { payment_intent: string; limit: number },
      options: { stripeAccount: string },
    ) => Promise<{ data?: ListedRefund[] }>;
    create: (
      params: { payment_intent: string; amount: number },
      options: StripeReleaseOptions,
    ) => Promise<unknown>;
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

type RefundState = 'succeeded' | 'failed' | 'open' | 'none';

/** Only succeeded is released. failed and canceled can be replaced. Everything else stays open. */
/** Succeeded refund cents. A missing amount does not count as a full refund. */
function succeededRefundCents(refund: ListedRefund): number {
  if (typeof refund.amount !== 'number' || !Number.isFinite(refund.amount) || refund.amount <= 0) {
    return 0;
  }
  return Math.round(refund.amount);
}

export type DepositRefundPlan =
  { action: 'covered' } | { action: 'pending' } | { action: 'refund'; amountCents: number };

/**
 * Compare succeeded refunds with the captured deposit. A smaller succeeded
 * refund is not a full refund. An in-flight refund blocks another create.
 * The amount to send is the uncovered remainder, and never more than
 * amount_received still left on the PaymentIntent.
 */
export function depositRefundPlan(input: {
  depositCents: number;
  amountReceivedCents: number | null;
  refunds: ListedRefund[];
}): DepositRefundPlan {
  let succeeded = 0;
  let open = false;
  for (const refund of input.refunds) {
    const state = refundState(refund);
    if (state === 'open') open = true;
    if (state === 'succeeded') succeeded += succeededRefundCents(refund);
  }
  if (open) return { action: 'pending' };
  const target = Math.max(0, Math.round(input.depositCents));
  if (succeeded >= target) return { action: 'covered' };
  const captured =
    input.amountReceivedCents != null &&
    Number.isFinite(input.amountReceivedCents) &&
    input.amountReceivedCents >= 0
      ? Math.round(input.amountReceivedCents)
      : target;
  const refundable = Math.max(0, captured - succeeded);
  const amount = Math.min(target - succeeded, refundable);
  if (amount <= 0) return { action: 'pending' };
  return { action: 'refund', amountCents: amount };
}

function refundState(result: unknown): RefundState {
  if (!result || typeof result !== 'object' || !('status' in result)) return 'none';
  const record = result as { object?: unknown; status?: unknown };
  if (record.object != null && record.object !== 'refund') return 'none';
  if (record.status === 'succeeded') return 'succeeded';
  if (record.status === 'failed' || record.status === 'canceled' || record.status === 'cancelled') {
    return 'failed';
  }
  if (typeof record.status === 'string' && record.status.length > 0) return 'open';
  return 'none';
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
    afterClaim?: () => Promise<void>;
  },
): Promise<{ error?: string }> {
  const { data: booking } = await admin
    .from('tenant_instant_bookings')
    .select(
      'id, status, visit_id, authorization_state, deposit_cents, stripe_payment_intent_id, deposit_refunded, deposit_refund_failed_at, deposit_refund_pending_at, stripe_setup_intent_id, stripe_payment_method_id, review_status, recurring_rule_id',
    )
    .eq('id', input.bookingId)
    .eq('tenant_id', input.tenantId)
    .maybeSingle();
  if (!booking) return { error: 'This booking is not waiting for approval.' };
  if (booking.review_status !== 'pending_approval' || booking.status !== 'hold') {
    if (
      booking.deposit_refund_failed_at &&
      booking.stripe_payment_intent_id &&
      (booking.review_status === 'declined' || booking.status === 'cancelled')
    ) {
      return refundRecordedDepositFailure(admin, stripe, {
        tenantId: input.tenantId,
        bookingId: booking.id,
        paymentIntentId: booking.stripe_payment_intent_id,
        depositCents: booking.deposit_cents,
        connectAccountId: input.connectAccountId,
        attemptKey: input.attemptKey,
      });
    }
    return { error: 'This booking is not waiting for approval.' };
  }

  const claimed = await claimPendingReview(admin, input.tenantId, booking.id, 'decline');
  if (!claimed.ok) {
    return {
      error:
        claimed.reason === 'in_progress'
          ? REVIEW_IN_PROGRESS_MESSAGE
          : 'This booking is not waiting for approval.',
    };
  }
  const claimAt = claimed.claimedAt;
  if (input.afterClaim) await input.afterClaim();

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
  const paymentIntentId = booking.stripe_payment_intent_id;
  const setupIntentId = booking.stripe_setup_intent_id;
  const attemptKey = input.attemptKey.trim();
  let depositRefunded = booking.deposit_refunded;

  const rememberRefund = async () => {
    if (!depositRefunded) return;
    await admin
      .from('tenant_instant_bookings')
      .update({
        deposit_refunded: true,
        deposit_refund_failed_at: null,
        deposit_refund_pending_at: null,
      })
      .eq('id', booking.id)
      .eq('tenant_id', input.tenantId);
  };

  const rememberRefundFailure = async () => {
    await admin
      .from('tenant_instant_bookings')
      .update({
        deposit_refund_failed_at: new Date().toISOString(),
        deposit_refund_pending_at: null,
      })
      .eq('id', booking.id)
      .eq('tenant_id', input.tenantId);
  };

  const rememberRefundPending = async () => {
    await admin
      .from('tenant_instant_bookings')
      .update({ deposit_refund_pending_at: new Date().toISOString() })
      .eq('id', booking.id)
      .eq('tenant_id', input.tenantId);
  };

  const stop = async (error: string) => {
    await rememberRefund();
    await releaseReviewClaim(admin, input.tenantId, booking.id, 'decline', claimAt);
    return { error };
  };

  if (!attemptKey || (needsMoney && (!stripe || !account))) return stop(DECLINE_RELEASE_ERROR);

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
    if (!released) return stop(DECLINE_RELEASE_ERROR);
  }

  if (stripe && account && effects.refundDeposit && paymentIntentId) {
    const refunded = await refundDepositRemainder(stripe, {
      tenantId: input.tenantId,
      bookingId: booking.id,
      paymentIntentId,
      depositCents: booking.deposit_cents,
      connectAccountId: account,
      attemptKey,
    });
    if (refunded === 'pending') {
      await rememberRefundPending();
      return stop(DECLINE_REFUND_PENDING_ERROR);
    }
    if (refunded === 'failed') {
      await rememberRefundFailure();
      return stop(DECLINE_REFUND_FAILED_ERROR);
    }
    depositRefunded = true;
    await rememberRefund();
  }

  if (stripe && account && effects.cancelSetup && setupIntentId) {
    let setup: SetupSnapshot;
    try {
      setup = await stripe.setupIntents.retrieve(setupIntentId, {}, { stripeAccount: account });
    } catch {
      return stop(DECLINE_RELEASE_ERROR);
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
      if (!released) return stop(DECLINE_RELEASE_ERROR);
    } else if (setupStatus !== 'succeeded' && setupStatus !== 'canceled') {
      return stop(DECLINE_RELEASE_ERROR);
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
        if (!detached) return stop(DECLINE_RELEASE_ERROR);
      }
    }
  }

  const { data: declinedRows, error: saveError } = await admin
    .from('tenant_instant_bookings')
    .update({
      status: 'cancelled',
      review_status: 'declined',
      deposit_refunded: depositRefunded,
      deposit_refund_failed_at: null,
      deposit_refund_pending_at: null,
      authorization_state: effects.cancelAuthorization ? 'cancelled' : booking.authorization_state,
      review_claimed_at: null,
      review_claimed_by: null,
    })
    .eq('id', booking.id)
    .eq('tenant_id', input.tenantId)
    .eq('review_status', 'pending_approval')
    .select('id');
  if (saveError || !declinedRows || declinedRows.length === 0) {
    if (saveError) return stop(DECLINE_SAVE_ERROR);
    const { data: fresh } = await admin
      .from('tenant_instant_bookings')
      .select('review_status')
      .eq('id', booking.id)
      .eq('tenant_id', input.tenantId)
      .maybeSingle();
    if (fresh?.review_status === 'pending_approval') return stop(REVIEW_IN_PROGRESS_MESSAGE);
    return stop('This booking is not waiting for approval.');
  }

  if (effects.cancelVisit && booking.visit_id) {
    const { data: visitRow } = await admin
      .from('tenant_scheduled_visits')
      .select('id, title, starts_at, ends_at, customer_id')
      .eq('id', booking.visit_id)
      .eq('tenant_id', input.tenantId)
      .maybeSingle();
    const { error: visitError } = await admin
      .from('tenant_scheduled_visits')
      .update({ status: 'cancelled' })
      .eq('id', booking.visit_id)
      .eq('tenant_id', input.tenantId);
    if (visitError) return { error: DECLINE_SAVE_ERROR };
    if (visitRow) {
      const { data: crew } = await admin
        .from('tenant_scheduled_visit_assignees')
        .select('user_id')
        .eq('visit_id', visitRow.id);
      await notifyVisitCancelled(admin, {
        tenantId: input.tenantId,
        visitId: visitRow.id,
        customerId: visitRow.customer_id,
        title: visitRow.title,
        startsAt: visitRow.starts_at,
        endsAt: visitRow.ends_at,
        assigneeIds: (crew ?? []).map((row) => row.user_id),
        actorUserId: null,
      });
    }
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

type RefundOutcome = 'covered' | 'pending' | 'failed';

async function amountReceivedCents(
  stripe: DeclineStripe,
  paymentIntentId: string,
  connectAccountId: string,
): Promise<number | null> {
  if (!stripe.paymentIntents.retrieve) return null;
  const paymentIntent = await stripe.paymentIntents.retrieve(
    paymentIntentId,
    {},
    { stripeAccount: connectAccountId },
  );
  return typeof paymentIntent.amount_received === 'number' ? paymentIntent.amount_received : null;
}

/** Refund only the uncovered deposit. A succeeded refund smaller than the deposit is not finished. */
async function refundDepositRemainder(
  stripe: DeclineStripe,
  input: {
    tenantId: string;
    bookingId: string;
    paymentIntentId: string;
    depositCents: number;
    connectAccountId: string;
    attemptKey: string;
  },
): Promise<RefundOutcome> {
  let amountReceived: number | null = null;
  try {
    amountReceived = await amountReceivedCents(
      stripe,
      input.paymentIntentId,
      input.connectAccountId,
    );
  } catch {
    return 'failed';
  }
  let listed: { data?: ListedRefund[] };
  try {
    listed = await stripe.refunds.list(
      { payment_intent: input.paymentIntentId, limit: 100 },
      { stripeAccount: input.connectAccountId },
    );
  } catch {
    return 'failed';
  }
  const plan = depositRefundPlan({
    depositCents: input.depositCents,
    amountReceivedCents: amountReceived,
    refunds: listed.data ?? [],
  });
  if (plan.action === 'covered') return 'covered';
  if (plan.action === 'pending') return 'pending';
  let createdState: RefundState = 'none';
  try {
    const created = await stripe.refunds.create(
      { payment_intent: input.paymentIntentId, amount: plan.amountCents },
      {
        stripeAccount: input.connectAccountId,
        idempotencyKey: declineAttemptKey(
          input.attemptKey,
          input.bookingId,
          `refund-${plan.amountCents}`,
        ),
      },
    );
    createdState = refundState(created);
  } catch (error) {
    if (!releaseAlreadyFinished(error)) return 'failed';
    createdState = 'succeeded';
  }
  if (createdState === 'failed') return 'failed';
  if (createdState !== 'succeeded') return 'pending';
  return 'covered';
}

async function refundRecordedDepositFailure(
  admin: Admin,
  stripe: DeclineStripe | null,
  input: {
    tenantId: string;
    bookingId: string;
    paymentIntentId: string;
    depositCents: number;
    connectAccountId: string | null;
    attemptKey: string;
  },
): Promise<{ error?: string }> {
  const account = input.connectAccountId;
  const attemptKey = input.attemptKey.trim();
  if (!stripe || !account || !attemptKey) return { error: DECLINE_REFUND_FAILED_ERROR };
  const outcome = await refundDepositRemainder(stripe, {
    tenantId: input.tenantId,
    bookingId: input.bookingId,
    paymentIntentId: input.paymentIntentId,
    depositCents: input.depositCents,
    connectAccountId: account,
    attemptKey,
  });
  if (outcome === 'covered') {
    await admin
      .from('tenant_instant_bookings')
      .update({
        deposit_refunded: true,
        deposit_refund_failed_at: null,
        deposit_refund_pending_at: null,
      })
      .eq('id', input.bookingId)
      .eq('tenant_id', input.tenantId);
    return {};
  }
  if (outcome === 'pending') {
    await admin
      .from('tenant_instant_bookings')
      .update({ deposit_refund_pending_at: new Date().toISOString() })
      .eq('id', input.bookingId)
      .eq('tenant_id', input.tenantId);
    return { error: DECLINE_REFUND_PENDING_ERROR };
  }
  await admin
    .from('tenant_instant_bookings')
    .update({
      deposit_refund_failed_at: new Date().toISOString(),
      deposit_refund_pending_at: null,
    })
    .eq('id', input.bookingId)
    .eq('tenant_id', input.tenantId);
  return { error: DECLINE_REFUND_FAILED_ERROR };
}

type ChargedIntent = { id: string; amountCents: number };

function chargesToUnwind(
  plan: QuoteCapturePlan,
  heldPaymentIntentId: string | null,
  result: CaptureResult | { error: string },
): ChargedIntent[] {
  if (!('authorizationState' in result)) return [];
  const charges: ChargedIntent[] = [];
  if ((plan.action === 'capture' || plan.action === 'capture_and_extra') && heldPaymentIntentId) {
    charges.push({
      id: heldPaymentIntentId,
      amountCents: plan.action === 'capture' ? plan.amountCents : plan.holdCents,
    });
  }
  if (result.extraPaymentIntentId && result.authorizationState === 'captured') {
    const amount =
      plan.action === 'charge_saved_method'
        ? plan.amountCents
        : plan.action === 'capture_and_extra'
          ? plan.extraCents
          : 0;
    if (amount > 0) charges.push({ id: result.extraPaymentIntentId, amountCents: amount });
  }
  return charges;
}

async function refundChargedIntents(
  stripe: DeclineStripe,
  input: {
    tenantId: string;
    bookingId: string;
    connectAccountId: string;
    attemptKey: string;
    charges: ChargedIntent[];
  },
): Promise<{ ok: true } | { ok: false; charge: ChargedIntent }> {
  for (const charge of input.charges) {
    try {
      const created = await stripe.refunds.create(
        { payment_intent: charge.id, amount: charge.amountCents },
        {
          stripeAccount: input.connectAccountId,
          idempotencyKey: `instant-booking-capture-refund-${input.bookingId}-${charge.id}-${charge.amountCents}-${input.attemptKey}`,
        },
      );
      if (refundState(created) === 'failed') return { ok: false, charge };
    } catch (error) {
      if (!releaseAlreadyFinished(error)) return { ok: false, charge };
    }
  }
  return { ok: true };
}

/**
 * Claim a pending booking before Stripe, the same way Decline does. If the
 * booking is declined before the charge can be saved, refund the PaymentIntent
 * this capture created or captured, including a new saved-card charge.
 */
export async function captureInstantBookingCharge(
  admin: Admin,
  stripe: QuoteStripe & DeclineStripe,
  input: {
    tenantId: string;
    bookingId: string;
    reviewStatus: string;
    heldPaymentIntentId: string | null;
    paymentMethodId: string | null;
    customerId: string | null;
    connectAccountId: string;
    currency: string;
    plan: QuoteCapturePlan;
    adjustedAmountCents: number | null;
    idempotencyKey?: string;
    attemptKey: string;
  },
): Promise<{ result: CaptureResult | { error: string }; wroteBooking: boolean }> {
  const blocked = input.reviewStatus === 'declined' ? DECLINED_BOOKING_CAPTURE_MESSAGE : null;
  if (blocked) return { result: { error: blocked }, wroteBooking: true };

  let claimAt: string | null = null;
  if (input.reviewStatus === 'pending_approval') {
    const claimed = await claimPendingReview(admin, input.tenantId, input.bookingId, 'capture');
    if (!claimed.ok) {
      return {
        result: {
          error:
            claimed.reason === 'in_progress'
              ? REVIEW_IN_PROGRESS_MESSAGE
              : 'This booking is not waiting for approval.',
        },
        wroteBooking: true,
      };
    }
    claimAt = claimed.claimedAt;
  }

  const chargesNothing =
    input.plan.action === 'nothing_due' || input.plan.action === 'already_captured';
  let reservationKey: string | null = null;
  let extraReservationKey: string | null = null;
  if (!chargesNothing) {
    const captureAmount =
      input.plan.action === 'charge_saved_method' || input.plan.action === 'capture'
        ? input.plan.amountCents
        : input.plan.action === 'capture_and_extra'
          ? input.plan.holdCents
          : 0;
    const { requireBookingCardCharge } = await import('@/lib/billing/bookingCardGate');
    const capturingHold =
      input.plan.action === 'capture' || input.plan.action === 'capture_and_extra';
    const chargeGate = await requireBookingCardCharge(admin, {
      tenantId: input.tenantId,
      customerId: input.customerId,
      amountCents: captureAmount,
      bookingId: input.bookingId,
      kind: 'booking_capture',
      collapseHoldDuplicate: capturingHold,
    });
    if (!chargeGate.ok) {
      if (claimAt) {
        await releaseReviewClaim(admin, input.tenantId, input.bookingId, 'capture', claimAt);
      }
      return { result: { error: chargeGate.message }, wroteBooking: true };
    }
    reservationKey = chargeGate.reservationKey;
    if (input.plan.action === 'capture_and_extra' && input.plan.extraCents > 0) {
      const extraGate = await requireBookingCardCharge(admin, {
        tenantId: input.tenantId,
        customerId: input.customerId,
        amountCents: input.plan.extraCents,
        bookingId: input.bookingId,
        kind: 'booking_capture',
        skipHoldReuse: true,
      });
      if (!extraGate.ok) {
        if (claimAt) {
          await releaseReviewClaim(admin, input.tenantId, input.bookingId, 'capture', claimAt);
        }
        return { result: { error: extraGate.message }, wroteBooking: true };
      }
      extraReservationKey = extraGate.reservationKey;
    }
  }

  const result = await executeQuoteCapture(stripe, {
    plan: input.plan,
    paymentIntentId: input.heldPaymentIntentId,
    paymentMethodId: input.paymentMethodId,
    customerId: input.customerId,
    connectAccountId: input.connectAccountId,
    currency: input.currency,
    bookingId: input.bookingId,
    tenantId: input.tenantId,
    idempotencyKey: input.idempotencyKey,
    foundingAttemptKey: reservationKey,
    extraFoundingAttemptKey: extraReservationKey,
  });

  if (!claimAt) return { result, wroteBooking: false };

  if (!('authorizationState' in result)) {
    await releaseReviewClaim(admin, input.tenantId, input.bookingId, 'capture', claimAt);
    return { result, wroteBooking: true };
  }

  const { data: saved } = await admin
    .from('tenant_instant_bookings')
    .update({
      authorization_state: result.authorizationState,
      extra_payment_intent_id: result.extraPaymentIntentId,
      balance_due_cents: result.balanceDueCents,
      adjusted_amount_cents: input.adjustedAmountCents,
      review_claimed_at: null,
      review_claimed_by: null,
    })
    .eq('id', input.bookingId)
    .eq('tenant_id', input.tenantId)
    .eq('review_status', 'pending_approval')
    .eq('review_claimed_by', 'capture')
    .eq('review_claimed_at', claimAt)
    .select('id');
  if (saved && saved.length > 0) return { result, wroteBooking: true };

  const charges = chargesToUnwind(input.plan, input.heldPaymentIntentId, result);
  const refunded = await refundChargedIntents(stripe, {
    tenantId: input.tenantId,
    bookingId: input.bookingId,
    connectAccountId: input.connectAccountId,
    attemptKey: input.attemptKey,
    charges,
  });
  if (!refunded.ok) {
    await admin
      .from('tenant_instant_bookings')
      .update({
        deposit_refund_failed_at: new Date().toISOString(),
        deposit_refund_pending_at: null,
        stripe_payment_intent_id: refunded.charge.id,
        deposit_cents: refunded.charge.amountCents,
      })
      .eq('id', input.bookingId)
      .eq('tenant_id', input.tenantId);
    return { result: { error: DECLINE_REFUND_FAILED_ERROR }, wroteBooking: true };
  }
  return { result: { error: DECLINED_BOOKING_CAPTURE_MESSAGE }, wroteBooking: true };
}
