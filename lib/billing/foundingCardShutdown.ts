import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/lib/supabase/database.types';
import { getStripe } from '@/lib/stripe/server';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';

type Admin = SupabaseClient<Database>;

export async function shutdownFoundingCardPayments(
  admin: Admin,
  tenantId: string,
  options?: { cancelHolds?: boolean; stripe?: Stripe | null },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isOutboundSuppressed()) {
    await admin
      .from('founding_card_controls')
      .update({
        shutdown_pending: false,
        shutdown_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('tenant_id', tenantId);
    return { ok: true };
  }

  const stripe = options?.stripe ?? getStripe();
  const { data: conn } = await admin
    .from('tenant_stripe_connect_accounts')
    .select('stripe_account_id')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (!stripe || !conn?.stripe_account_id) {
    await admin
      .from('founding_card_controls')
      .update({
        shutdown_pending: false,
        shutdown_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('tenant_id', tenantId);
    return { ok: true };
  }

  const errors: string[] = [];
  const { data: attempts } = await admin
    .from('tenant_invoice_card_attempts')
    .select('stripe_checkout_session_id, stripe_payment_intent_id, status')
    .eq('tenant_id', tenantId)
    .in('status', ['open', 'pending', 'requires_action']);

  for (const attempt of attempts ?? []) {
    if (attempt.stripe_checkout_session_id) {
      try {
        await stripe.checkout.sessions.expire(
          attempt.stripe_checkout_session_id,
          {},
          { stripeAccount: conn.stripe_account_id },
        );
      } catch (error) {
        errors.push(error instanceof Error ? error.message : 'checkout expire failed');
      }
    }
    if (attempt.stripe_payment_intent_id) {
      try {
        await stripe.paymentIntents.cancel(
          attempt.stripe_payment_intent_id,
          {},
          { stripeAccount: conn.stripe_account_id },
        );
      } catch (error) {
        errors.push(error instanceof Error ? error.message : 'payment cancel failed');
      }
    }
  }

  if (options?.cancelHolds) {
    const { data: bookings } = await admin
      .from('tenant_instant_bookings')
      .select('id, stripe_payment_intent_id, authorization_state')
      .eq('tenant_id', tenantId)
      .eq('authorization_state', 'authorized');
    for (const booking of bookings ?? []) {
      if (!booking.stripe_payment_intent_id) continue;
      try {
        await stripe.paymentIntents.cancel(
          booking.stripe_payment_intent_id,
          {},
          { stripeAccount: conn.stripe_account_id },
        );
        await admin
          .from('tenant_instant_bookings')
          .update({ authorization_state: 'cancelled' })
          .eq('id', booking.id)
          .eq('tenant_id', tenantId);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : 'hold cancel failed');
      }
    }
  }

  const errorText = errors[0]?.slice(0, 500) ?? null;
  await admin
    .from('founding_card_controls')
    .update({
      shutdown_pending: Boolean(errorText),
      shutdown_error: errorText,
      updated_at: new Date().toISOString(),
    })
    .eq('tenant_id', tenantId);

  if (errorText) {
    await admin.from('founding_card_alerts').insert({
      tenant_id: tenantId,
      kind: 'shutdown_failed',
      detail: errorText,
    });
    return { ok: false, error: errorText };
  }
  return { ok: true };
}

export async function retryPendingFoundingCardShutdowns(admin: Admin): Promise<number> {
  const { data, error } = await admin
    .from('founding_card_controls')
    .select('tenant_id, pause_reason')
    .eq('shutdown_pending', true);
  if (error || !data) return 0;
  let retried = 0;
  for (const row of data) {
    const fraud =
      row.pause_reason === 'dispute' ||
      row.pause_reason === 'early_fraud_warning' ||
      row.pause_reason === 'failed_cards';
    await shutdownFoundingCardPayments(admin, row.tenant_id, { cancelHolds: fraud });
    retried += 1;
  }
  return retried;
}
