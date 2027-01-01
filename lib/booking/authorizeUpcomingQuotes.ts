import type { SupabaseClient } from '@supabase/supabase-js';
import {
  amountDueForBooking,
  bookingNeedsFreshAuthorization,
  CARD_AUTHORIZATION_WINDOW_MS,
} from '@/lib/booking/bookingSafeguards';
import { createManualAuthorization, type QuoteStripe } from '@/lib/booking/quoteCapture';
import {
  clearVisitPaymentRisk,
  markVisitPaymentFailed,
} from '@/lib/schedule/notifyVisitCancellation';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

export async function authorizeUpcomingQuoteHolds(
  admin: Admin,
  stripe: QuoteStripe,
  now = new Date(),
): Promise<{ authorized: number; errors: number; suppressed?: boolean }> {
  if (isOutboundSuppressed()) return { authorized: 0, errors: 0, suppressed: true };
  const horizon = new Date(now.getTime() + CARD_AUTHORIZATION_WINDOW_MS).toISOString();
  const { data, error } = await admin
    .from('tenant_instant_bookings')
    .select(
      'id, tenant_id, visit_id, status, authorization_state, authorization_expires_at, starts_at, price_cents, quoted_amount_cents, adjusted_amount_cents, stripe_payment_method_id, stripe_payment_intent_id, stripe_customer_id, currency',
    )
    .eq('status', 'confirmed')
    .in('authorization_state', ['setup_saved', 'authorized'])
    .gt('starts_at', now.toISOString())
    .lte('starts_at', horizon);
  if (error || !data) return { authorized: 0, errors: 1 };

  let authorized = 0;
  let errors = 0;
  for (const row of data) {
    const due = bookingNeedsFreshAuthorization(
      {
        status: row.status,
        authorizationState: row.authorization_state,
        startsAtMs: Date.parse(row.starts_at),
        authorizationExpiresAtMs: row.authorization_expires_at
          ? Date.parse(row.authorization_expires_at)
          : null,
      },
      now.getTime(),
    );
    if (!due || !row.stripe_payment_method_id || !row.stripe_customer_id) continue;
    const { data: account } = await admin
      .from('tenant_stripe_connect_accounts')
      .select('stripe_account_id')
      .eq('tenant_id', row.tenant_id)
      .maybeSingle();
    if (!account?.stripe_account_id) {
      errors += 1;
      continue;
    }
    const amountCents = amountDueForBooking({
      priceCents: row.price_cents,
      quotedAmountCents: row.quoted_amount_cents,
      adjustedAmountCents: row.adjusted_amount_cents,
    });
    const { requireBookingCardCharge } = await import('@/lib/billing/bookingCardGate');
    const chargeGate = await requireBookingCardCharge(admin, {
      tenantId: row.tenant_id,
      amountCents,
      bookingId: row.id,
      kind: 'booking_hold',
    });
    if (!chargeGate.ok) {
      errors += 1;
      continue;
    }
    const created = await createManualAuthorization(stripe, {
      amountCents,
      currency: row.currency || 'usd',
      customerId: row.stripe_customer_id,
      paymentMethodId: row.stripe_payment_method_id,
      connectAccountId: account.stripe_account_id,
      bookingId: row.id,
      tenantId: row.tenant_id,
      previousPaymentIntentId:
        row.authorization_state === 'authorized' ? row.stripe_payment_intent_id : null,
      nowMs: now.getTime(),
      foundingAttemptKey: chargeGate.reservationKey,
    });
    if ('error' in created) {
      errors += 1;
      if (row.visit_id) {
        await markVisitPaymentFailed(admin, { tenantId: row.tenant_id, visitId: row.visit_id });
      }
      continue;
    }
    const saved = await admin
      .from('tenant_instant_bookings')
      .update({
        authorization_state: 'authorized',
        stripe_payment_intent_id: created.paymentIntentId,
        authorization_amount_cents: created.amountCents,
        authorization_expires_at: created.expiresAt,
        balance_due_cents: 0,
      })
      .eq('id', row.id)
      .eq('tenant_id', row.tenant_id);
    if (saved.error) errors += 1;
    else {
      authorized += 1;
      if (row.visit_id) {
        await clearVisitPaymentRisk(admin, { tenantId: row.tenant_id, visitId: row.visit_id });
      }
    }
  }
  return { authorized, errors };
}
