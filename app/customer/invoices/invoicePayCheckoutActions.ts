'use server';

import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';
import { customerInvoicePayGateMessage } from '@/lib/billing/customerOnlinePaymentsCopy';
import { headers } from 'next/headers';
import {
  assertConnectChargeAllowed,
  foundingFreeMonthCardOnly,
} from '@/lib/billing/connectChargeGuard';
import { trustedClientIp } from '@/lib/booking/bookingGuards';
import { getStripe } from '@/lib/stripe/server';
import { isOutboundSuppressed, OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';
import { getCustomerPortalOriginFromRequest } from '@/lib/portal/customerPortalOrigin';
import {
  parseConnectApplicationFeeBps,
  paymentIntentApplicationFeeAmountCents,
} from '@/lib/billing/connectApplicationFee';
import { invoiceCollectibleCents } from '@/lib/promotions/invoiceCollectible';
import {
  beginInvoiceCheckoutAttempt,
  CHECKOUT_ATTEMPT_TTL_MS,
  savedPaymentMethodDb,
} from '@/lib/billing/savedPaymentMethods';
import { invoiceQuotePaymentDenied } from '@/lib/customer/supersededQuotePayment';
import {
  invoiceCheckoutName,
  loadInvoiceImportedNumber,
} from '@/lib/billing/importedInvoiceFields';

export async function createCustomerInvoicePayCheckoutSessionAction(
  formData: FormData,
): Promise<void> {
  const invoiceId = String(formData.get('invoice_id') ?? '').trim();
  const auth = await requirePortalAccess('customer', `/invoices/${invoiceId}`);
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx?.customerIds.length) {
    redirect('/access-denied?reason=no_customer_profile');
  }

  const admin = createAdminClient();
  const { data: inv, error: invErr } = await admin
    .from('tenant_invoices')
    .select(
      'id, tenant_id, title, currency, status, amount_cents, amount_paid_cents, customer_id, quote_id, promo_discount_cents, wallet_credit_applied_cents',
    )
    .eq('id', invoiceId)
    .maybeSingle();

  if (invErr || !inv || inv.status === 'void') {
    redirect(`/invoices/${invoiceId}?error=${encodeURIComponent('Invoice not found.')}`);
  }
  if (!ctx.customerIds.includes(inv.customer_id)) {
    redirect(
      `/invoices/${invoiceId}?error=${encodeURIComponent('You do not have access to this invoice.')}`,
    );
  }

  const quotePayDenied = await invoiceQuotePaymentDenied(admin, {
    tenantId: inv.tenant_id,
    quoteId: inv.quote_id,
  });
  if (quotePayDenied) {
    redirect(`/invoices/${invoiceId}?error=${encodeURIComponent(quotePayDenied)}`);
  }

  const gate = await requireConnectForOnlinePayments(admin, inv.tenant_id);
  if (!gate.ok) {
    redirect(
      `/invoices/${invoiceId}?error=${encodeURIComponent(customerInvoicePayGateMessage(gate.message))}`,
    );
  }

  const collectibleForGate = invoiceCollectibleCents(inv);
  const velocity = await assertConnectChargeAllowed(admin, {
    tenantId: inv.tenant_id,
    customerId: inv.customer_id,
    actorUserId: auth.user.id,
    kind: 'invoice_pay',
    amountCents: collectibleForGate,
    invoiceId,
    ip: trustedClientIp(await headers()),
    officeStarted: false,
    attemptKey: `portal-pay-${invoiceId}-${collectibleForGate}`,
    audience: 'customer',
  });
  if (!velocity.ok) {
    redirect(`/invoices/${invoiceId}?error=${encodeURIComponent(velocity.message)}`);
  }

  const { data: conn, error: connErr } = await admin
    .from('tenant_stripe_connect_accounts')
    .select('stripe_account_id')
    .eq('tenant_id', inv.tenant_id)
    .maybeSingle();

  if (connErr || !conn?.stripe_account_id) {
    redirect(
      `/invoices/${invoiceId}?error=${encodeURIComponent('This provider has not finished payment setup.')}`,
    );
  }

  const collectible = invoiceCollectibleCents(inv);
  if (collectible <= 0) {
    redirect(`/invoices/${invoiceId}?error=${encodeURIComponent('Invoice is already paid.')}`);
  }

  if (isOutboundSuppressed()) {
    redirect(`/invoices/${invoiceId}?error=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`);
  }

  const stripe = getStripe();
  if (!stripe) {
    redirect(`/invoices/${invoiceId}?error=${encodeURIComponent('Stripe is not configured.')}`);
  }

  const origin = await getCustomerPortalOriginFromRequest();
  const feeBps = parseConnectApplicationFeeBps();
  const applicationFeeAmount = paymentIntentApplicationFeeAmountCents(collectible, feeBps);
  const currency = (inv.currency ?? 'usd').toLowerCase();
  const claim = await beginInvoiceCheckoutAttempt(admin, {
    tenantId: inv.tenant_id,
    invoiceId,
    customerId: inv.customer_id,
    amountCents: collectible,
    currency,
  });
  if (!claim.ok) {
    redirect(`/invoices/${invoiceId}?error=${encodeURIComponent(claim.error)}`);
  }
  if (!claim.skipped && claim.stripeCheckoutSessionId) {
    const existing = await stripe.checkout.sessions.retrieve(
      claim.stripeCheckoutSessionId,
      {},
      { stripeAccount: conn.stripe_account_id },
    );
    if (existing.url && existing.status === 'open') redirect(existing.url);
  }

  let session: Awaited<ReturnType<typeof stripe.checkout.sessions.create>>;
  try {
    session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        line_items: [
          {
            price_data: {
              currency: (inv.currency ?? 'usd').toLowerCase(),
              unit_amount: collectible,
              product_data: {
                name: invoiceCheckoutName({
                  ...inv,
                  imported_invoice_id: await loadInvoiceImportedNumber(
                    admin,
                    invoiceId,
                    inv.tenant_id,
                  ),
                }),
              },
            },
            quantity: 1,
          },
        ],
        success_url: `${origin}/invoices/${invoiceId}?checkout=success`,
        cancel_url: `${origin}/invoices/${invoiceId}?checkout=canceled`,
        expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_ATTEMPT_TTL_MS / 1000,
        ...((await foundingFreeMonthCardOnly(admin, inv.tenant_id))
          ? { payment_method_types: ['card'] }
          : {}),
        metadata: {
          tenant_id: inv.tenant_id,
          invoice_id: invoiceId,
          kind: 'tenant_invoice_pay',
          ...(!claim.skipped ? { attempt_id: claim.attemptId } : {}),
          ...(velocity.reservationKey
            ? { founding_card_attempt_key: velocity.reservationKey }
            : {}),
        },
        payment_intent_data: {
          metadata: {
            tenant_id: inv.tenant_id,
            invoice_id: invoiceId,
            kind: 'tenant_invoice_pay',
            ...(velocity.reservationKey
              ? { founding_card_attempt_key: velocity.reservationKey }
              : {}),
          },
          ...(applicationFeeAmount ? { application_fee_amount: applicationFeeAmount } : {}),
        },
      },
      { stripeAccount: conn.stripe_account_id },
    );
  } catch {
    if (!claim.skipped) {
      await savedPaymentMethodDb(admin).finishCardAttempt({
        attemptId: claim.attemptId,
        tenantId: inv.tenant_id,
        status: 'failed',
      });
    }
    redirect(`/invoices/${invoiceId}?error=${encodeURIComponent('Could not start checkout.')}`);
  }

  if (!session.url) {
    if (!claim.skipped) {
      await savedPaymentMethodDb(admin).finishCardAttempt({
        attemptId: claim.attemptId,
        tenantId: inv.tenant_id,
        status: 'failed',
      });
    }
    redirect(`/invoices/${invoiceId}?error=${encodeURIComponent('Could not start checkout.')}`);
  }

  if (!claim.skipped) {
    await savedPaymentMethodDb(admin).noteCardAttemptProcessor({
      attemptId: claim.attemptId,
      tenantId: inv.tenant_id,
      stripeCheckoutSessionId: session.id,
    });
  }
  const { noteFoundingCardReservationStripeId } =
    await import('@/lib/billing/foundingCardSafeguards');
  await noteFoundingCardReservationStripeId(
    admin,
    inv.tenant_id,
    velocity.reservationKey,
    session.id,
  );

  redirect(session.url);
}
