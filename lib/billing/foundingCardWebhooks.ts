import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/lib/supabase/database.types';
import { resolveConnectTenantId } from '@/lib/stripe/connectChargeMirrorHandlers';
import {
  completeFoundingCardReservation,
  foundingCardsAllowConnect,
  pauseFoundingCardPayments,
  recordFoundingCardFailure,
  releaseFoundingCardReservation,
} from '@/lib/billing/foundingCardSafeguards';
import { shutdownFoundingCardPayments } from '@/lib/billing/foundingCardShutdown';

type Admin = SupabaseClient<Database>;

function meta(object: { metadata?: Stripe.Metadata | null }): Record<string, string> {
  return (object.metadata ?? {}) as Record<string, string>;
}

export async function handleFoundingCardPaymentFailed(
  admin: Admin,
  paymentIntent: Stripe.PaymentIntent,
  connectAccountId: string,
): Promise<void> {
  const tenantId =
    paymentIntent.metadata?.tenant_id?.trim() ||
    (await resolveConnectTenantId(admin, connectAccountId));
  if (!tenantId) return;
  const access = await foundingCardsAllowConnect(admin, tenantId);
  if (!access.founding) return;
  const metadata = meta(paymentIntent);
  await recordFoundingCardFailure(admin, {
    tenantId,
    attemptKey: `pi-failed-${paymentIntent.id}`,
    invoiceId: metadata.invoice_id || null,
    officeStarted: metadata.kind === 'tenant_invoice_saved_card' && !metadata.customer_id,
  });
}

export async function handleFoundingCardSetupFailed(
  admin: Admin,
  setup: Stripe.SetupIntent,
  connectAccountId: string,
): Promise<void> {
  const tenantId =
    setup.metadata?.tenant_id?.trim() || (await resolveConnectTenantId(admin, connectAccountId));
  if (!tenantId) return;
  await recordFoundingCardFailure(admin, {
    tenantId,
    attemptKey: `seti-failed-${setup.id}`,
    officeStarted: false,
  });
}

export async function handleFoundingCardCheckoutExpired(
  admin: Admin,
  session: Stripe.Checkout.Session,
  connectAccountId: string,
): Promise<void> {
  const tenantId =
    session.metadata?.tenant_id?.trim() || (await resolveConnectTenantId(admin, connectAccountId));
  if (!tenantId) return;
  const invoiceId = session.metadata?.invoice_id;
  const amount = session.amount_total ?? 0;
  if (invoiceId) {
    await releaseFoundingCardReservation(admin, tenantId, `guest-pay-${invoiceId}-${amount}`);
    await releaseFoundingCardReservation(admin, tenantId, `portal-pay-${invoiceId}-${amount}`);
    await releaseFoundingCardReservation(admin, tenantId, `office-pay-${invoiceId}-${amount}`);
  }
}

export async function handleFoundingCardPaymentSucceeded(
  admin: Admin,
  paymentIntent: Stripe.PaymentIntent,
  connectAccountId: string,
): Promise<void> {
  const tenantId =
    paymentIntent.metadata?.tenant_id?.trim() ||
    (await resolveConnectTenantId(admin, connectAccountId));
  if (!tenantId) return;
  const access = await foundingCardsAllowConnect(admin, tenantId);
  if (!access.founding) return;
  const invoiceId = paymentIntent.metadata?.invoice_id;
  const amount = paymentIntent.amount ?? 0;
  const key = invoiceId ? `office-pay-${invoiceId}-${amount}` : `pi-${paymentIntent.id}`;
  await completeFoundingCardReservation(admin, tenantId, key, paymentIntent.id);
  if (access.paused) {
    await admin.from('founding_card_alerts').insert({
      tenant_id: tenantId,
      kind: 'in_flight',
      detail: `Payment ${paymentIntent.id} finished while card payments were paused.`,
    });
  }
}

export async function handleFoundingCardDisputeOrFraud(
  admin: Admin,
  connectAccountId: string,
  reason: 'dispute' | 'early_fraud_warning',
): Promise<void> {
  const tenantId = await resolveConnectTenantId(admin, connectAccountId);
  if (!tenantId) return;
  const access = await foundingCardsAllowConnect(admin, tenantId);
  if (!access.founding) return;
  await pauseFoundingCardPayments(admin, tenantId, reason, true);
  await shutdownFoundingCardPayments(admin, tenantId, { cancelHolds: true });
}
