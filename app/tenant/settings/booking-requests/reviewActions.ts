'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import { notifyInstantBookingConfirmed } from '@/lib/booking/notifyInstantBooking';
import { finalizeInstantBookingRecord } from '@/lib/booking/confirmInstantBooking';
import {
  amountDueForBooking,
  bookingNeedsFreshAuthorization,
  quoteCapturePlan,
} from '@/lib/booking/bookingSafeguards';
import {
  createManualAuthorization,
  executeQuoteCapture,
  type QuoteStripe,
} from '@/lib/booking/quoteCapture';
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

export async function approveInstantBookingAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const bookingId = String(formData.get('booking_id') ?? '').trim();
  const access = await requireBookingOffice(slug);
  if ('error' in access || !bookingId) return;
  const { data: booking } = await access.admin
    .from('tenant_instant_bookings')
    .select('id, status, review_status, starts_at, authorization_state, authorization_expires_at')
    .eq('id', bookingId)
    .eq('tenant_id', access.tenantId)
    .maybeSingle();
  if (!booking || booking.review_status !== 'pending_approval' || booking.status !== 'hold') return;

  await access.admin
    .from('tenant_instant_bookings')
    .update({ review_status: 'approved', hold_expires_at: booking.starts_at })
    .eq('id', booking.id)
    .eq('tenant_id', access.tenantId);

  const finalized = await finalizeInstantBookingRecord(access.admin, access.tenantId, booking.id);
  if ('error' in finalized) return;
  await notifyInstantBookingConfirmed(access.admin, {
    tenantId: access.tenantId,
    bookingId: booking.id,
    visitId: finalized.visitId,
  }).catch(() => undefined);

  const stripe = getStripe();
  if (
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
      const created = await createManualAuthorization(stripe as unknown as QuoteStripe, {
        amountCents: amountDueForBooking({
          priceCents: fresh.price_cents,
          quotedAmountCents: fresh.quoted_amount_cents,
          adjustedAmountCents: fresh.adjusted_amount_cents,
        }),
        currency: fresh.currency || 'usd',
        customerId: fresh.stripe_customer_id,
        paymentMethodId: fresh.stripe_payment_method_id,
        connectAccountId: account.stripe_account_id,
        bookingId: fresh.id,
        tenantId: access.tenantId,
        previousPaymentIntentId:
          fresh.authorization_state === 'authorized' ? fresh.stripe_payment_intent_id : null,
      });
      if (!('error' in created)) {
        await access.admin
          .from('tenant_instant_bookings')
          .update({
            authorization_state: 'authorized',
            stripe_payment_intent_id: created.paymentIntentId,
            authorization_amount_cents: created.amountCents,
            authorization_expires_at: created.expiresAt,
          })
          .eq('id', fresh.id)
          .eq('tenant_id', access.tenantId);
      }
    }
  }
  revalidatePath('/schedule');
  revalidatePath('/settings/booking-requests/review');
}

export async function declineInstantBookingAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const bookingId = String(formData.get('booking_id') ?? '').trim();
  const access = await requireBookingOffice(slug);
  if ('error' in access || !bookingId) return;
  const { data: booking } = await access.admin
    .from('tenant_instant_bookings')
    .select('id, stripe_payment_intent_id, authorization_state')
    .eq('id', bookingId)
    .eq('tenant_id', access.tenantId)
    .eq('review_status', 'pending_approval')
    .maybeSingle();
  if (!booking) return;
  const stripe = getStripe();
  if (stripe && booking.authorization_state === 'authorized' && booking.stripe_payment_intent_id) {
    const { data: account } = await access.admin
      .from('tenant_stripe_connect_accounts')
      .select('stripe_account_id')
      .eq('tenant_id', access.tenantId)
      .maybeSingle();
    if (account?.stripe_account_id) {
      await stripe.paymentIntents
        .cancel(booking.stripe_payment_intent_id, {}, { stripeAccount: account.stripe_account_id })
        .catch(() => undefined);
    }
  }
  await access.admin
    .from('tenant_instant_bookings')
    .update({
      status: 'cancelled',
      review_status: 'declined',
      authorization_state:
        booking.authorization_state === 'authorized' ? 'cancelled' : booking.authorization_state,
    })
    .eq('id', booking.id)
    .eq('tenant_id', access.tenantId);
  await access.admin
    .from('tenant_booking_slot_locks')
    .delete()
    .eq('booking_id', booking.id)
    .eq('tenant_id', access.tenantId);
  revalidatePath('/settings/booking-requests/review');
}

export async function captureInstantBookingAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const bookingId = String(formData.get('booking_id') ?? '').trim();
  const access = await requireBookingOffice(slug);
  if ('error' in access || !bookingId) return;
  const auth = await getAuthContext();
  if (!auth) return;
  const { data: booking } = await access.admin
    .from('tenant_instant_bookings')
    .select(
      'id, visit_id, currency, price_cents, quoted_amount_cents, adjusted_amount_cents, authorization_state, authorization_amount_cents, stripe_payment_intent_id, stripe_payment_method_id, stripe_customer_id',
    )
    .eq('id', bookingId)
    .eq('tenant_id', access.tenantId)
    .maybeSingle();
  if (!booking) return;
  const { data: account } = await access.admin
    .from('tenant_stripe_connect_accounts')
    .select('stripe_account_id')
    .eq('tenant_id', access.tenantId)
    .maybeSingle();
  const stripe = getStripe();
  if (!stripe || !account?.stripe_account_id) return;
  const dueCents = amountDueForBooking({
    priceCents: booking.price_cents,
    quotedAmountCents: booking.quoted_amount_cents,
    adjustedAmountCents: booking.adjusted_amount_cents,
  });
  const plan = quoteCapturePlan({
    authorizationState: booking.authorization_state,
    authorizedCents: booking.authorization_amount_cents,
    dueCents,
  });
  const result = await executeQuoteCapture(stripe as unknown as QuoteStripe, {
    plan,
    paymentIntentId: booking.stripe_payment_intent_id,
    paymentMethodId: booking.stripe_payment_method_id,
    customerId: booking.stripe_customer_id,
    connectAccountId: account.stripe_account_id,
    currency: booking.currency || 'usd',
    bookingId: booking.id,
    tenantId: access.tenantId,
  });
  if ('authorizationState' in result) {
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
}
