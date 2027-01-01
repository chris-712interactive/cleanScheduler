import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/lib/supabase/database.types';
import { resolveConnectTenantId } from '@/lib/stripe/connectChargeMirrorHandlers';
import {
  completeFoundingCardReservation,
  findFoundingCardReservation,
  foundingCardsAllowConnect,
  pauseFoundingCardPayments,
  readFoundingCardAttemptKey,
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
  const reservation = await findFoundingCardReservation(admin, {
    tenantId,
    attemptKey: readFoundingCardAttemptKey(metadata),
    stripeId: paymentIntent.id,
    invoiceId: metadata.invoice_id || null,
  });
  await recordFoundingCardFailure(admin, {
    tenantId,
    attemptKey: `pi-failed-${paymentIntent.id}`,
    invoiceId: reservation?.invoice_id ?? metadata.invoice_id ?? null,
    ipHash: reservation?.ip_hash ?? null,
    officeStarted: reservation?.office_started ?? false,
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
  const reservation = await findFoundingCardReservation(admin, {
    tenantId,
    attemptKey: readFoundingCardAttemptKey(meta(setup)),
    stripeId: setup.id,
  });
  await recordFoundingCardFailure(admin, {
    tenantId,
    attemptKey: `seti-failed-${setup.id}`,
    ipHash: reservation?.ip_hash ?? null,
    officeStarted: reservation?.office_started ?? false,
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
  const reservation = await findFoundingCardReservation(admin, {
    tenantId,
    attemptKey: readFoundingCardAttemptKey(meta(session)),
    stripeId: session.id,
    invoiceId: session.metadata?.invoice_id || null,
  });
  if (!reservation) {
    console.error('[founding-card] expire missed reservation', {
      tenantId,
      sessionId: session.id,
    });
    return;
  }
  await releaseFoundingCardReservation(admin, tenantId, reservation.attempt_key);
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
  const metadata = meta(paymentIntent);
  await completeFoundingCardReservation(
    admin,
    tenantId,
    readFoundingCardAttemptKey(metadata),
    paymentIntent.id,
    metadata.invoice_id || null,
  );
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
