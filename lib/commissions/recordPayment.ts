import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/lib/supabase/database.types';
import { recordPlatformAuditEvent } from '@/lib/audit/recordPlatformAuditEvent';
import { loadFoundingOffer } from '@/lib/billing/foundingOffer';
import {
  addUtcMonths,
  commissionableCheckoutCents,
  commissionableInvoiceCents,
  isYearOnePayment,
  payableAt,
  residualBasisCents,
  yearOneCommissionCents,
  yearOneLedgerKey,
} from '@/lib/commissions/calculate';
import { isMissingCommissionSchema } from '@/lib/commissions/schema';
import {
  stripePaymentIntentIdFromInvoice,
  stripeSubscriptionIdFromInvoice,
} from '@/lib/stripe/stripeBasilCompat';

type Admin = SupabaseClient<Database>;

const SYSTEM_ACTOR = '00000000-0000-4000-8000-000000000000';

export interface RecordCommissionPaymentInput {
  tenantId: string;
  paymentKey: string;
  amountPaidExTaxCents: number;
  taxCents: number;
  paidAt: Date;
  stripeInvoiceId?: string | null;
  stripeChargeId?: string | null;
  stripePaymentIntentId?: string | null;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  plan?: string | null;
  billingInterval?: string | null;
}

async function loadLeadForTenant(admin: Admin, tenantId: string) {
  const { data, error } = await admin
    .from('platform_sales_leads')
    .select('id, assigned_to_user_id, business_name, tenant_id, stage')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error && !isMissingCommissionSchema(error)) throw new Error(error.message);
  return data;
}

async function assigneeRole(admin: Admin, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const { data } = await admin
    .from('user_profiles')
    .select('app_role')
    .eq('user_id', userId)
    .maybeSingle();
  return data?.app_role ?? null;
}

export async function lockCommissionAttribution(
  admin: Admin,
  tenantId: string,
  reason: string,
): Promise<string | null> {
  const { data, error } = await admin.rpc('lock_platform_commission_attribution', {
    p_tenant_id: tenantId,
    p_lead_id: null,
    p_reason: reason,
  });
  if (error) {
    if (isMissingCommissionSchema(error)) return null;
    throw new Error(error.message);
  }
  return data ?? null;
}

async function snapshotPlan(
  admin: Admin,
  tenantId: string,
  attributionId: string,
  input: RecordCommissionPaymentInput,
): Promise<void> {
  const founding = await loadFoundingOffer(admin, tenantId);
  const foundingDiscount =
    Boolean(founding.offer) &&
    founding.offer?.choice != null &&
    founding.offer.status !== 'continued' &&
    founding.offer.status !== 'refunded';
  const plan = input.plan ?? founding.offer?.plan ?? null;
  const { data: billing } = await admin
    .from('tenant_billing_accounts')
    .select('platform_plan, billing_interval, stripe_customer_id, stripe_subscription_id')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  const resolvedPlan = plan ?? billing?.platform_plan ?? null;
  const interval = input.billingInterval ?? billing?.billing_interval ?? 'month';
  const basis = residualBasisCents({
    plan: resolvedPlan,
    foundingDiscountActive: foundingDiscount,
  });
  const firstPaidAt = input.paidAt;
  await admin
    .from('platform_commission_attributions')
    .update({
      plan: resolvedPlan,
      billing_interval: interval,
      list_monthly_cents: residualBasisCents({
        plan: resolvedPlan,
        foundingDiscountActive: false,
      }),
      residual_basis_cents: basis,
      founding_discount: foundingDiscount,
      first_paid_at: firstPaidAt.toISOString(),
      year_one_ends_at: addUtcMonths(firstPaidAt, 12).toISOString(),
      residual_ends_at: addUtcMonths(firstPaidAt, 24).toISOString(),
      stripe_customer_id:
        input.stripeCustomerId ??
        billing?.stripe_customer_id ??
        founding.offer?.prepaid_payment_intent_id ??
        null,
      stripe_subscription_id:
        input.stripeSubscriptionId ??
        billing?.stripe_subscription_id ??
        founding.offer?.stripe_subscription_id ??
        null,
    })
    .eq('id', attributionId)
    .is('first_paid_at', null);
}

export async function recordPlatformCommissionPayment(
  admin: Admin,
  input: RecordCommissionPaymentInput,
): Promise<{ recorded: boolean; attributionId: string | null }> {
  if (input.amountPaidExTaxCents <= 0) {
    return { recorded: false, attributionId: null };
  }

  const existingPayment = await admin
    .from('platform_commission_payments')
    .select('id, attribution_id')
    .eq('payment_key', input.paymentKey)
    .maybeSingle();
  if (existingPayment.error) {
    if (isMissingCommissionSchema(existingPayment.error)) {
      return { recorded: false, attributionId: null };
    }
    throw new Error(existingPayment.error.message);
  }
  if (existingPayment.data) {
    return { recorded: false, attributionId: existingPayment.data.attribution_id };
  }

  let attributionId = await lockCommissionAttribution(admin, input.tenantId, 'first_payment');
  if (!attributionId) {
    const lead = await loadLeadForTenant(admin, input.tenantId);
    const role = await assigneeRole(admin, lead?.assigned_to_user_id ?? null);
    if (role !== 'sales') {
      return { recorded: false, attributionId: null };
    }
    attributionId = await lockCommissionAttribution(admin, input.tenantId, 'first_payment');
  }
  if (!attributionId) return { recorded: false, attributionId: null };

  const { data: attribution, error: attributionError } = await admin
    .from('platform_commission_attributions')
    .select('*')
    .eq('id', attributionId)
    .maybeSingle();
  if (attributionError) {
    if (isMissingCommissionSchema(attributionError)) {
      return { recorded: false, attributionId: null };
    }
    throw new Error(attributionError.message);
  }
  if (!attribution) return { recorded: false, attributionId: null };

  if (!attribution.first_paid_at) {
    await snapshotPlan(admin, input.tenantId, attributionId, input);
  } else if (input.stripeSubscriptionId && !attribution.stripe_subscription_id) {
    await admin
      .from('platform_commission_attributions')
      .update({ stripe_subscription_id: input.stripeSubscriptionId })
      .eq('id', attributionId);
  }

  const { data: locked } = await admin
    .from('platform_commission_attributions')
    .select('*')
    .eq('id', attributionId)
    .maybeSingle();
  if (!locked) return { recorded: false, attributionId };

  const holdUntil = payableAt(input.paidAt);
  const { data: payment, error: paymentError } = await admin
    .from('platform_commission_payments')
    .insert({
      attribution_id: attributionId,
      tenant_id: input.tenantId,
      payment_key: input.paymentKey,
      stripe_invoice_id: input.stripeInvoiceId ?? null,
      stripe_charge_id: input.stripeChargeId ?? null,
      stripe_payment_intent_id: input.stripePaymentIntentId ?? null,
      amount_paid_cents: input.amountPaidExTaxCents,
      tax_cents: input.taxCents,
      paid_at: input.paidAt.toISOString(),
      payable_at: holdUntil.toISOString(),
    })
    .select('id')
    .maybeSingle();
  if (paymentError) {
    if (paymentError.code === '23505') {
      return { recorded: false, attributionId };
    }
    throw new Error(paymentError.message);
  }
  if (!payment) return { recorded: false, attributionId };

  const firstPaidAt = new Date(locked.first_paid_at ?? input.paidAt.toISOString());
  if (isYearOnePayment(input.paidAt, firstPaidAt)) {
    const amount = yearOneCommissionCents(input.amountPaidExTaxCents, locked.year_one_rate_bps);
    if (amount > 0) {
      const lead = await loadLeadForTenant(admin, input.tenantId);
      const { error: ledgerError } = await admin.from('platform_commission_ledger').insert({
        attribution_id: attributionId,
        payment_id: payment.id,
        rep_user_id: locked.rep_user_id,
        kind: 'year_one',
        unique_key: yearOneLedgerKey(input.paymentKey),
        amount_cents: amount,
        rate_bps: locked.year_one_rate_bps,
        basis_cents: input.amountPaidExTaxCents,
        company_name: lead?.business_name ?? null,
        earned_at: input.paidAt.toISOString(),
        payable_at: holdUntil.toISOString(),
      });
      if (ledgerError && ledgerError.code !== '23505') {
        throw new Error(ledgerError.message);
      }
    }
  }

  await recordPlatformAuditEvent(admin, {
    actorUserId: SYSTEM_ACTOR,
    action: 'commission.payment_recorded',
    targetTenantId: input.tenantId,
    payload: {
      paymentKey: input.paymentKey,
      amountPaidExTaxCents: input.amountPaidExTaxCents,
      attributionId,
    },
  });

  return { recorded: true, attributionId };
}

function invoiceTaxCents(invoice: Stripe.Invoice): number {
  const taxes = (
    invoice as Stripe.Invoice & {
      total_taxes?: Array<{ amount?: number | null }> | null;
      tax?: number | null;
    }
  ).total_taxes;
  if (Array.isArray(taxes) && taxes.length > 0) {
    return taxes.reduce((sum, row) => sum + Math.max(0, row.amount ?? 0), 0);
  }
  const tax = (invoice as Stripe.Invoice & { tax?: number | null }).tax;
  return Math.max(0, tax ?? 0);
}

async function resolveTenantIdFromInvoice(
  admin: Admin,
  invoice: Stripe.Invoice,
): Promise<string | null> {
  const metaTenant =
    invoice.metadata?.tenant_id?.trim() ||
    invoice.parent?.subscription_details?.metadata?.tenant_id?.trim();
  if (metaTenant) return metaTenant;
  const subscriptionId = stripeSubscriptionIdFromInvoice(invoice);
  if (subscriptionId) {
    const { data } = await admin
      .from('tenant_billing_accounts')
      .select('tenant_id')
      .eq('stripe_subscription_id', subscriptionId)
      .maybeSingle();
    if (data?.tenant_id) return data.tenant_id;
    const { data: founding } = await admin
      .from('founding_offers')
      .select('tenant_id')
      .eq('stripe_subscription_id', subscriptionId)
      .maybeSingle();
    if (founding?.tenant_id) return founding.tenant_id;
  }
  const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
  if (customerId) {
    const { data } = await admin
      .from('tenant_billing_accounts')
      .select('tenant_id')
      .eq('stripe_customer_id', customerId)
      .maybeSingle();
    if (data?.tenant_id) return data.tenant_id;
  }
  return null;
}

export async function recordCommissionFromInvoice(
  admin: Admin,
  invoice: Stripe.Invoice,
  stripe?: Stripe | null,
): Promise<void> {
  if (invoice.status && invoice.status !== 'paid') return;
  const taxCents = invoiceTaxCents(invoice);
  const amount = commissionableInvoiceCents({
    amountPaidCents: invoice.amount_paid ?? 0,
    taxCents,
    totalCents: invoice.total ?? null,
    totalExcludingTaxCents:
      (invoice as Stripe.Invoice & { total_excluding_tax?: number | null }).total_excluding_tax ??
      null,
  });
  if (amount <= 0) return;
  const tenantId = await resolveTenantIdFromInvoice(admin, invoice);
  if (!tenantId) return;
  const paidAt = invoice.status_transitions?.paid_at
    ? new Date(invoice.status_transitions.paid_at * 1000)
    : new Date();
  let paymentIntentId = stripePaymentIntentIdFromInvoice(invoice);
  let chargeId: string | null =
    typeof (invoice as Stripe.Invoice & { charge?: string | { id: string } | null }).charge ===
    'string'
      ? ((invoice as Stripe.Invoice & { charge?: string | null }).charge ?? null)
      : ((invoice as Stripe.Invoice & { charge?: { id: string } | null }).charge?.id ?? null);
  if (stripe && invoice.id && (!paymentIntentId || !chargeId)) {
    try {
      const fresh = await stripe.invoices.retrieve(invoice.id, { expand: ['payments'] });
      paymentIntentId = paymentIntentId ?? stripePaymentIntentIdFromInvoice(fresh);
      if (!chargeId && paymentIntentId) {
        const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
        chargeId =
          typeof pi.latest_charge === 'string' ? pi.latest_charge : (pi.latest_charge?.id ?? null);
      }
    } catch {
      // Keep the webhook payload ids when Stripe retrieve is unavailable.
    }
  }
  await recordPlatformCommissionPayment(admin, {
    tenantId,
    paymentKey: `invoice:${invoice.id}`,
    amountPaidExTaxCents: amount,
    taxCents,
    paidAt,
    stripeInvoiceId: invoice.id,
    stripeChargeId: chargeId,
    stripePaymentIntentId: paymentIntentId,
    stripeCustomerId:
      typeof invoice.customer === 'string' ? invoice.customer : (invoice.customer?.id ?? null),
    stripeSubscriptionId: stripeSubscriptionIdFromInvoice(invoice),
    plan: invoice.metadata?.platform_plan ?? null,
    billingInterval: invoice.metadata?.billing_interval ?? null,
  });
}

export async function recordCommissionFromCheckout(
  admin: Admin,
  session: Stripe.Checkout.Session,
): Promise<void> {
  if (session.metadata?.kind === 'text_pack') return;
  if (session.payment_status && session.payment_status !== 'paid') return;
  const tenantId = session.metadata?.tenant_id?.trim();
  if (!tenantId) return;
  const taxCents =
    session.total_details?.amount_tax != null ? Math.max(0, session.total_details.amount_tax) : 0;
  const amount = commissionableCheckoutCents({
    amountSubtotalCents: session.amount_subtotal,
    amountTotalCents: session.amount_total,
    taxCents,
  });
  if (amount <= 0) return;
  const paymentIntentId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : (session.payment_intent?.id ?? null);
  const invoiceId =
    typeof session.invoice === 'string' ? session.invoice : (session.invoice?.id ?? null);
  const paymentKey = invoiceId
    ? `invoice:${invoiceId}`
    : paymentIntentId
      ? `pi:${paymentIntentId}`
      : `checkout:${session.id}`;
  await recordPlatformCommissionPayment(admin, {
    tenantId,
    paymentKey,
    amountPaidExTaxCents: amount,
    taxCents,
    paidAt: new Date(),
    stripeInvoiceId: invoiceId,
    stripePaymentIntentId: paymentIntentId,
    stripeCustomerId:
      typeof session.customer === 'string' ? session.customer : (session.customer?.id ?? null),
    stripeSubscriptionId:
      typeof session.subscription === 'string'
        ? session.subscription
        : (session.subscription?.id ?? null),
    plan: session.metadata?.platform_plan ?? null,
    billingInterval: session.metadata?.billing_interval ?? null,
  });
}
