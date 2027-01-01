'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import { notifyInstantBookingConfirmed } from '@/lib/booking/notifyInstantBooking';
import {
  amountDueForBooking,
  bookingNeedsFreshAuthorization,
  captureBlockedForDeclinedBooking,
  quoteCapturePlan,
} from '@/lib/booking/bookingSafeguards';
import {
  approvePendingInstantBooking,
  captureInstantBookingCharge,
  declinePendingInstantBooking,
  type DeclineStripe,
} from '@/lib/booking/pendingBookingReview';
import { createManualAuthorization, type QuoteStripe } from '@/lib/booking/quoteCapture';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { getStripe } from '@/lib/stripe/server';
import { createAdminClient } from '@/lib/supabase/server';

async function requireBookingOffice(slug: string) {
  const membership = await requireTenantPortalAccess(slug, '/settings/booking-requests/review');
  if (!canManageTeamInvitesAndRoles(membership.role)) {
    return { error: 'Only owners and admins can review bookings.' as const };
  }
  return { admin: createAdminClient(), tenantId: membership.tenantId };
}

export type ReviewActionState = { error?: string };

export async function approveInstantBookingAction(
  _prev: ReviewActionState,
  formData: FormData,
): Promise<ReviewActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const bookingId = String(formData.get('booking_id') ?? '').trim();
  const access = await requireBookingOffice(slug);
  if ('error' in access || !bookingId) return { error: 'This booking could not be approved.' };
  const approved = await approvePendingInstantBooking(access.admin, {
    tenantId: access.tenantId,
    bookingId,
  });
  if ('error' in approved) return { error: approved.error };

  const { data: booking } = await access.admin
    .from('tenant_instant_bookings')
    .select('id, starts_at, authorization_state, authorization_expires_at')
    .eq('id', bookingId)
    .eq('tenant_id', access.tenantId)
    .maybeSingle();
  await notifyInstantBookingConfirmed(access.admin, {
    tenantId: access.tenantId,
    bookingId,
    visitId: approved.visitId,
  }).catch(() => undefined);

  const stripe = getStripe();
  if (
    booking &&
    stripe &&
    bookingNeedsFreshAuthorization(
      {
        status: 'confirmed',
        authorizationState: booking.authorization_state,
        startsAtMs: Date.parse(booking.starts_at),
        authorizationExpiresAtMs: booking.authorization_expires_at
          ? Date.parse(booking.authorization_expires_at)
          : null,
      },
      Date.now(),
    )
  ) {
    const { data: fresh } = await access.admin
      .from('tenant_instant_bookings')
      .select(
        'id, currency, price_cents, quoted_amount_cents, adjusted_amount_cents, stripe_customer_id, stripe_payment_method_id, stripe_payment_intent_id, authorization_state',
      )
      .eq('id', booking.id)
      .eq('tenant_id', access.tenantId)
      .maybeSingle();
    const { data: account } = await access.admin
      .from('tenant_stripe_connect_accounts')
      .select('stripe_account_id')
      .eq('tenant_id', access.tenantId)
      .maybeSingle();
    if (fresh?.stripe_customer_id && fresh.stripe_payment_method_id && account?.stripe_account_id) {
      const holdCents = amountDueForBooking({
        priceCents: fresh.price_cents,
        quotedAmountCents: fresh.quoted_amount_cents,
        adjustedAmountCents: fresh.adjusted_amount_cents,
      });
      const { requireBookingCardCharge } = await import('@/lib/billing/bookingCardGate');
      const chargeGate = await requireBookingCardCharge(access.admin, {
        tenantId: access.tenantId,
        amountCents: holdCents,
        bookingId: fresh.id,
        kind: 'booking_hold',
      });
      if (!chargeGate.ok) return { error: chargeGate.message };
      const created = await createManualAuthorization(stripe as unknown as QuoteStripe, {
        foundingAttemptKey: chargeGate.reservationKey,
        amountCents: holdCents,
        currency: fresh.currency || 'usd',
        customerId: fresh.stripe_customer_id,
        paymentMethodId: fresh.stripe_payment_method_id,
        connectAccountId: account.stripe_account_id,
        bookingId: fresh.id,
        tenantId: access.tenantId,
        previousPaymentIntentId:
          fresh.authorization_state === 'authorized' ? fresh.stripe_payment_intent_id : null,
      });
      if ('error' in created) {
        if (approved.visitId) {
          const { markVisitPaymentFailed } = await import('@/lib/schedule/notifyVisitCancellation');
          await markVisitPaymentFailed(access.admin, {
            tenantId: access.tenantId,
            visitId: approved.visitId,
          });
        }
      } else {
        const saved = await access.admin
          .from('tenant_instant_bookings')
          .update({
            authorization_state: 'authorized',
            stripe_payment_intent_id: created.paymentIntentId,
            authorization_amount_cents: created.amountCents,
            authorization_expires_at: created.expiresAt,
          })
          .eq('id', fresh.id)
          .eq('tenant_id', access.tenantId);
        if (!saved.error && approved.visitId) {
          const { clearVisitPaymentRisk } = await import('@/lib/schedule/notifyVisitCancellation');
          await clearVisitPaymentRisk(access.admin, {
            tenantId: access.tenantId,
            visitId: approved.visitId,
          });
        }
      }
    }
  }
  revalidatePath('/schedule');
  revalidatePath('/settings/booking-requests/review');
  return {};
}

export async function declineInstantBookingAction(
  _prev: ReviewActionState,
  formData: FormData,
): Promise<ReviewActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const bookingId = String(formData.get('booking_id') ?? '').trim();
  const access = await requireBookingOffice(slug);
  if ('error' in access || !bookingId) return { error: 'This booking could not be declined.' };
  const { data: account } = await access.admin
    .from('tenant_stripe_connect_accounts')
    .select('stripe_account_id')
    .eq('tenant_id', access.tenantId)
    .maybeSingle();
  const declined = await declinePendingInstantBooking(
    access.admin,
    getStripe() as unknown as DeclineStripe | null,
    {
      tenantId: access.tenantId,
      bookingId,
      connectAccountId: account?.stripe_account_id ?? null,
      attemptKey: randomUUID(),
    },
  );
  if (declined.error) return { error: declined.error };
  revalidatePath('/schedule');
  revalidatePath('/settings/booking-requests/review');
  return {};
}

export async function captureInstantBookingAction(
  _prev: ReviewActionState,
  formData: FormData,
): Promise<ReviewActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const bookingId = String(formData.get('booking_id') ?? '').trim();
  const access = await requireBookingOffice(slug);
  if ('error' in access || !bookingId) return { error: 'This charge could not be started.' };
  const auth = await getAuthContext();
  if (!auth) return { error: 'This charge could not be started.' };
  const { data: booking } = await access.admin
    .from('tenant_instant_bookings')
    .select(
      'id, visit_id, currency, price_cents, quoted_amount_cents, adjusted_amount_cents, authorization_state, authorization_amount_cents, balance_due_cents, stripe_payment_intent_id, stripe_payment_method_id, stripe_customer_id, review_status',
    )
    .eq('id', bookingId)
    .eq('tenant_id', access.tenantId)
    .maybeSingle();
  if (!booking) return { error: 'This booking could not be charged.' };
  const declinedMessage = captureBlockedForDeclinedBooking(booking.review_status);
  if (declinedMessage) return { error: declinedMessage };
  const { data: account } = await access.admin
    .from('tenant_stripe_connect_accounts')
    .select('stripe_account_id')
    .eq('tenant_id', access.tenantId)
    .maybeSingle();
  const stripe = getStripe();
  if (!stripe || !account?.stripe_account_id) {
    return { error: 'Card payments are not available for this workspace.' };
  }
  const dueCents = amountDueForBooking({
    priceCents: booking.price_cents,
    quotedAmountCents: booking.quoted_amount_cents,
    adjustedAmountCents: booking.adjusted_amount_cents,
  });
  const plan = quoteCapturePlan({
    authorizationState: booking.authorization_state,
    authorizedCents: booking.authorization_amount_cents,
    dueCents,
    balanceDueCents: booking.balance_due_cents,
  });
  const attempt = String(formData.get('charge_attempt') ?? '').trim() || booking.id;
  const outcome = await captureInstantBookingCharge(
    access.admin,
    stripe as unknown as QuoteStripe & DeclineStripe,
    {
      tenantId: access.tenantId,
      bookingId: booking.id,
      reviewStatus: booking.review_status,
      heldPaymentIntentId: booking.stripe_payment_intent_id,
      paymentMethodId: booking.stripe_payment_method_id,
      customerId: booking.stripe_customer_id,
      connectAccountId: account.stripe_account_id,
      currency: booking.currency || 'usd',
      plan,
      adjustedAmountCents: booking.adjusted_amount_cents ?? dueCents,
      attemptKey: attempt,
      idempotencyKey:
        booking.authorization_state === 'captured_extra_due'
          ? `booking-balance-${booking.id}-${booking.balance_due_cents}-${attempt}`
          : undefined,
    },
  );
  const result = outcome.result;
  if (!outcome.wroteBooking && 'authorizationState' in result) {
    await access.admin
      .from('tenant_instant_bookings')
      .update({
        authorization_state: result.authorizationState,
        extra_payment_intent_id: result.extraPaymentIntentId,
        balance_due_cents: result.balanceDueCents,
        adjusted_amount_cents: booking.adjusted_amount_cents ?? dueCents,
      })
      .eq('id', booking.id)
      .eq('tenant_id', access.tenantId);
    if (booking.visit_id) {
      await access.admin
        .from('tenant_scheduled_visits')
        .update({ expected_amount_cents: dueCents })
        .eq('id', booking.visit_id)
        .eq('tenant_id', access.tenantId);
    }
  }
  revalidatePath(`/schedule/${booking.visit_id ?? ''}`);
  revalidatePath('/settings/booking-requests/review');
  return result.error ? { error: result.error } : {};
}
