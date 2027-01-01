'use server';

import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { headers } from 'next/headers';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';
import {
  assertConnectChargeAllowed,
  foundingFreeMonthCardOnly,
} from '@/lib/billing/connectChargeGuard';
import { trustedClientIp } from '@/lib/booking/bookingGuards';
import { getStripe } from '@/lib/stripe/server';
import { isOutboundSuppressed, OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';
import {
  parseConnectApplicationFeeBps,
  paymentIntentApplicationFeeAmountCents,
} from '@/lib/billing/connectApplicationFee';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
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

export async function startGuestInvoicePayCheckoutAction(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '').trim();
  if (!token) redirect('/pay/invalid');

  const admin = createAdminClient();
  const { data: row } = await admin
    .from('tenant_invoice_pay_tokens')
    .select('id, tenant_id, invoice_id, expires_at, used_at, token')
    .eq('token', token)
    .maybeSingle();

  if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) {
    redirect(`/pay/${encodeURIComponent(token)}`);
  }

  const gate = await requireConnectForOnlinePayments(admin, row.tenant_id);
  if (!gate.ok) {
    redirect(`/pay/${encodeURIComponent(token)}`);
  }

  const [{ data: inv }, { data: conn }] = await Promise.all([
    admin
      .from('tenant_invoices')
      .select('id, title, currency, status, amount_cents, amount_paid_cents, customer_id, quote_id')
      .eq('id', row.invoice_id)
      .eq('tenant_id', row.tenant_id)
      .maybeSingle(),
    admin
      .from('tenant_stripe_connect_accounts')
      .select('stripe_account_id')
      .eq('tenant_id', row.tenant_id)
      .maybeSingle(),
  ]);

  if (!inv || inv.status === 'void' || !conn?.stripe_account_id) {
    redirect(`/pay/${encodeURIComponent(token)}`);
  }

  const quotePayDenied = await invoiceQuotePaymentDenied(admin, {
    tenantId: row.tenant_id,
    quoteId: inv.quote_id,
  });
  if (quotePayDenied) {
    redirect(`/pay/${encodeURIComponent(token)}?error=${encodeURIComponent(quotePayDenied)}`);
  }

  const remaining = inv.amount_cents - inv.amount_paid_cents;
  if (remaining <= 0) {
    redirect(`/pay/${encodeURIComponent(token)}`);
  }

  const velocity = await assertConnectChargeAllowed(admin, {
    tenantId: row.tenant_id,
    customerId: inv.customer_id,
    actorUserId: null,
    kind: 'invoice_pay',
    amountCents: remaining,
    invoiceId: inv.id,
    ip: trustedClientIp(await headers()),
    officeStarted: false,
    attemptKey: `guest-pay-${row.id}-${remaining}`,
    audience: 'customer',
  });
  if (!velocity.ok) {
    redirect(`/pay/${encodeURIComponent(token)}?error=${encodeURIComponent(velocity.message)}`);
  }

  if (isOutboundSuppressed()) {
    redirect(
      `/pay/${encodeURIComponent(token)}?error=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`,
    );
  }

  const stripe = getStripe();
  if (!stripe) {
    redirect(`/pay/${encodeURIComponent(token)}`);
  }

  const origin = getPublicOrigin(null);
  const feeBps = parseConnectApplicationFeeBps();
  const applicationFeeAmount = paymentIntentApplicationFeeAmountCents(remaining, feeBps);
  const currency = (inv.currency ?? 'usd').toLowerCase();
  const claim = await beginInvoiceCheckoutAttempt(admin, {
    tenantId: row.tenant_id,
    invoiceId: inv.id,
    customerId: inv.customer_id,
    amountCents: remaining,
    currency,
  });
  if (!claim.ok) {
    redirect(`/pay/${encodeURIComponent(token)}?error=${encodeURIComponent(claim.error)}`);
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
              unit_amount: remaining,
              product_data: {
                name: invoiceCheckoutName({
                  ...inv,
                  imported_invoice_id: await loadInvoiceImportedNumber(
                    admin,
                    row.invoice_id,
                    row.tenant_id,
                  ),
                }),
              },
            },
            quantity: 1,
          },
        ],
        success_url: `${origin}/pay/${encodeURIComponent(token)}?checkout=success`,
        cancel_url: `${origin}/pay/${encodeURIComponent(token)}?checkout=canceled`,
        expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_ATTEMPT_TTL_MS / 1000,
        ...((await foundingFreeMonthCardOnly(admin, row.tenant_id))
          ? { payment_method_types: ['card'] }
          : {}),
        metadata: {
          tenant_id: row.tenant_id,
          invoice_id: inv.id,
          kind: 'tenant_invoice_pay',
          pay_token: token,
          ...(!claim.skipped ? { attempt_id: claim.attemptId } : {}),
          ...(velocity.reservationKey
            ? { founding_card_attempt_key: velocity.reservationKey }
            : {}),
        },
        payment_intent_data: {
          metadata: {
            tenant_id: row.tenant_id,
            invoice_id: inv.id,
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
        tenantId: row.tenant_id,
        status: 'failed',
      });
    }
    redirect(`/pay/${encodeURIComponent(token)}`);
  }

  if (!session.url) {
    if (!claim.skipped) {
      await savedPaymentMethodDb(admin).finishCardAttempt({
        attemptId: claim.attemptId,
        tenantId: row.tenant_id,
        status: 'failed',
      });
    }
    redirect(`/pay/${encodeURIComponent(token)}`);
  }

  if (!claim.skipped) {
    await savedPaymentMethodDb(admin).noteCardAttemptProcessor({
      attemptId: claim.attemptId,
      tenantId: row.tenant_id,
      stripeCheckoutSessionId: session.id,
    });
  }
  const { noteFoundingCardReservationStripeId } =
    await import('@/lib/billing/foundingCardSafeguards');
  await noteFoundingCardReservationStripeId(
    admin,
    row.tenant_id,
    velocity.reservationKey,
    session.id,
  );

  redirect(session.url);
}
