'use server';

import { createAdminClient } from '@/lib/supabase/server';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { headers } from 'next/headers';
import { assertConnectChargeAllowed } from '@/lib/billing/connectChargeGuard';
import { trustedClientIp } from '@/lib/booking/bookingGuards';
import {
  authorizeSavedCardActor,
  type SavedCardPayResult,
} from '@/lib/billing/savedPaymentMethodAccess';
import {
  chargeInvoiceWithSavedCard,
  finalizeSavedCardPayment,
  savedPaymentMethodDb,
} from '@/lib/billing/savedPaymentMethods';
import { getStripe } from '@/lib/stripe/server';
import { invoiceQuotePaymentDenied } from '@/lib/customer/supersededQuotePayment';

async function customerInvoiceTarget(
  invoiceId: string,
): Promise<
  | { ok: true; tenantId: string; customerId: string; actorUserId: string }
  | { ok: false; error: string }
> {
  const auth = await requirePortalAccess('customer', `/invoices/${invoiceId}`);
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx?.customerIds.length) return { ok: false, error: 'You do not have access to this card.' };
  const admin = createAdminClient();
  const { data: inv } = await admin
    .from('tenant_invoices')
    .select('id, tenant_id, customer_id, quote_id')
    .eq('id', invoiceId)
    .maybeSingle();
  if (!inv) return { ok: false, error: 'Invoice not found.' };
  const quotePayDenied = await invoiceQuotePaymentDenied(admin, {
    tenantId: inv.tenant_id,
    quoteId: inv.quote_id,
  });
  if (quotePayDenied) return { ok: false, error: quotePayDenied };
  const access = authorizeSavedCardActor(
    {
      kind: 'customer',
      links: ctx.links.map((link) => ({ tenantId: link.tenantId, customerId: link.customerId })),
    },
    { tenantId: inv.tenant_id, customerId: inv.customer_id },
    'manage',
  );
  if (!access.ok) return { ok: false, error: access.error };
  return {
    ok: true,
    tenantId: inv.tenant_id,
    customerId: inv.customer_id,
    actorUserId: auth.user.id,
  };
}

export async function payCustomerInvoiceWithSavedCard(
  invoiceId: string,
  cardId: string,
): Promise<SavedCardPayResult> {
  const target = await customerInvoiceTarget(invoiceId);
  if (!target.ok) return target;
  const admin = createAdminClient();
  const { data: invoiceAmount } = await admin
    .from('tenant_invoices')
    .select('amount_cents, amount_paid_cents')
    .eq('id', invoiceId)
    .eq('tenant_id', target.tenantId)
    .maybeSingle();
  const velocity = await assertConnectChargeAllowed(admin, {
    tenantId: target.tenantId,
    customerId: target.customerId,
    actorUserId: target.actorUserId,
    kind: 'invoice_pay',
    amountCents: Math.max(
      0,
      (invoiceAmount?.amount_cents ?? 0) - (invoiceAmount?.amount_paid_cents ?? 0),
    ),
    invoiceId,
    ip: trustedClientIp(await headers()),
    officeStarted: false,
    attemptKey: `portal-saved-${invoiceId}`,
    audience: 'customer',
    foundingKind: 'saved_card',
  });
  if (!velocity.ok) return { ok: false, error: velocity.message };
  const stripe = getStripe();
  if (!stripe) return { ok: false, error: 'Stripe is not configured.' };
  return chargeInvoiceWithSavedCard(
    { stripe, db: savedPaymentMethodDb(admin) },
    {
      tenantId: target.tenantId,
      customerId: target.customerId,
      invoiceId,
      cardId,
      customerPresent: true,
      foundingAttemptKey: velocity.reservationKey ?? null,
    },
  );
}

export async function finalizeCustomerInvoiceSavedCard(
  invoiceId: string,
  paymentIntentId: string,
): Promise<SavedCardPayResult> {
  const target = await customerInvoiceTarget(invoiceId);
  if (!target.ok) return target;
  const stripe = getStripe();
  if (!stripe) return { ok: false, error: 'Stripe is not configured.' };
  return finalizeSavedCardPayment(
    { stripe, db: savedPaymentMethodDb(createAdminClient()) },
    {
      tenantId: target.tenantId,
      customerId: target.customerId,
      invoiceId,
      paymentIntentId,
    },
  );
}
