import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database, Json } from '@/lib/supabase/database.types';
import { afterInvoicePaymentRecorded } from '@/lib/integrations/emitInvoiceWebhook';
import { sendInvoiceReceiptEmail } from '@/lib/email/invoiceReceiptEmail';
import { retrieveConnectSubscription, subscriptionPeriodIso } from '@/lib/stripe/stripeBasilCompat';
import { settleWaitingVisits } from '@/lib/billing/applySubscriptionCoverage';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import { invoiceCollectibleCents } from '@/lib/promotions/invoiceCollectible';
import { refundCaptureOnSettledInvoice } from '@/lib/billing/invoiceOverpay';

export {
  handleSavedCardPaymentIntentSucceeded,
  handleSavedCardPaymentIntentFailed,
  handleSavedMethodSetupIntentSucceeded,
} from '@/lib/billing/savedPaymentMethods';

type Admin = SupabaseClient<Database>;

export async function handleConnectAccountUpdated(
  admin: Admin,
  account: Stripe.Account,
): Promise<void> {
  let tenantId = account.metadata?.tenant_id as string | undefined;
  if (!tenantId) {
    const { data } = await admin
      .from('tenant_stripe_connect_accounts')
      .select('tenant_id')
      .eq('stripe_account_id', account.id)
      .maybeSingle();
    tenantId = data?.tenant_id;
  }
  if (!tenantId) return;

  await admin
    .from('tenant_stripe_connect_accounts')
    .update({
      charges_enabled: account.charges_enabled ?? false,
      payouts_enabled: account.payouts_enabled ?? false,
      details_submitted: account.details_submitted ?? false,
      requirements_disabled_reason: account.requirements?.disabled_reason ?? null,
      requirements_currently_due: (account.requirements?.currently_due as Json | null) ?? null,
      last_event_at: new Date().toISOString(),
    })
    .eq('tenant_id', tenantId);
}

export async function handleTenantInvoiceCheckoutCompleted(
  admin: Admin,
  session: Stripe.Checkout.Session,
  options?: { stripe?: Stripe; connectAccountId?: string },
): Promise<void> {
  if (session.metadata?.kind !== 'tenant_invoice_pay') return;
  const tenantId = session.metadata.tenant_id as string | undefined;
  const invoiceId = session.metadata.invoice_id as string | undefined;
  if (!tenantId || !invoiceId) return;

  const amountTotal = session.amount_total ?? 0;
  if (amountTotal <= 0) return;

  const pi =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : (session.payment_intent?.id ?? null);

  const { data: inv, error: invErr } = await admin
    .from('tenant_invoices')
    .select(
      'id, tenant_id, status, amount_cents, amount_paid_cents, promo_discount_cents, wallet_credit_applied_cents',
    )
    .eq('id', invoiceId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (invErr || !inv || inv.status === 'void') return;

  await admin
    .from('tenant_invoices')
    .update({ source: 'checkout' })
    .eq('id', invoiceId)
    .eq('tenant_id', tenantId)
    .eq('source', 'manual');

  const remaining = inv.amount_cents - inv.amount_paid_cents;
  const attemptId = session.metadata?.attempt_id?.trim() || null;
  if (remaining <= 0) {
    if (pi) {
      const { data: existing } = await admin
        .from('tenant_invoice_payments')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('invoice_id', invoiceId)
        .eq('stripe_payment_intent_id', pi)
        .maybeSingle();
      if (existing) return;
    }
    if (!options?.stripe || !options.connectAccountId || !pi) {
      console.error('[invoice-overpay] checkout capture on a settled invoice was not refunded', {
        tenantId,
        invoiceId,
        paymentIntentId: pi,
      });
      throw new Error('Settled invoice received a Checkout capture that could not be refunded.');
    }
    await refundCaptureOnSettledInvoice({
      admin,
      stripe: options.stripe,
      connectAccountId: options.connectAccountId,
      tenantId,
      invoiceId,
      paymentIntentId: pi,
      amountCents: amountTotal,
      source: 'checkout',
    });
    if (attemptId) {
      await admin
        .from('tenant_invoice_card_attempts')
        .update({ status: 'failed', stripe_payment_intent_id: pi })
        .eq('id', attemptId)
        .eq('tenant_id', tenantId)
        .eq('status', 'open');
    }
    return;
  }

  const collectible = invoiceCollectibleCents(inv);
  const applied = Math.min(amountTotal, remaining);

  const { data: inserted, error: insErr } = await admin
    .from('tenant_invoice_payments')
    .insert({
      tenant_id: tenantId,
      invoice_id: invoiceId,
      amount_cents: applied,
      method: 'card',
      notes: 'Stripe Checkout (customer)',
      recorded_via: 'stripe_checkout',
      stripe_checkout_session_id: session.id,
      stripe_payment_intent_id: pi,
      gross_amount_cents: amountTotal,
    })
    .select('id')
    .maybeSingle();

  if (attemptId && !insErr) {
    await admin
      .from('tenant_invoice_card_attempts')
      .update({
        status: 'succeeded',
        ...(pi ? { stripe_payment_intent_id: pi } : {}),
        stripe_checkout_session_id: session.id,
      })
      .eq('id', attemptId)
      .eq('tenant_id', tenantId)
      .eq('status', 'open');
  }

  if (insErr?.code === '23505') {
    return;
  }
  if (insErr) {
    throw new Error(insErr.message);
  }

  if (collectible > 0 && applied >= collectible) {
    const promo = inv.promo_discount_cents ?? 0;
    const wallet = inv.wallet_credit_applied_cents ?? 0;
    const settled = inv.amount_paid_cents + applied + promo + wallet;
    if (settled >= inv.amount_cents) {
      await admin
        .from('tenant_invoices')
        .update({ status: 'paid' })
        .eq('id', invoiceId)
        .eq('tenant_id', tenantId)
        .neq('status', 'void');
    }
  }

  const payToken = session.metadata?.pay_token?.trim();
  if (payToken) {
    await admin
      .from('tenant_invoice_pay_tokens')
      .update({ used_at: new Date().toISOString() })
      .eq('tenant_id', tenantId)
      .eq('invoice_id', invoiceId)
      .eq('token', payToken)
      .is('used_at', null);
  }

  await afterInvoicePaymentRecorded(admin, { tenantId, invoiceId });
  await sendInvoiceReceiptEmail(admin, {
    tenantId,
    invoiceId,
    paymentAmountCents: applied,
  });

  const paymentRowId = inserted?.id;
  if (!paymentRowId || !options?.stripe || !options?.connectAccountId || !pi) {
    return;
  }
  if (isOutboundSuppressed()) return;

  try {
    const piFull = await options.stripe.paymentIntents.retrieve(
      pi,
      { expand: ['latest_charge.balance_transaction'] },
      { stripeAccount: options.connectAccountId },
    );
    const charge = piFull.latest_charge as Stripe.Charge | null | undefined;
    const bt = charge?.balance_transaction as Stripe.BalanceTransaction | string | null | undefined;
    const btx = typeof bt === 'object' && bt && 'fee' in bt ? bt : null;
    const appFee =
      typeof piFull.application_fee_amount === 'number' ? piFull.application_fee_amount : null;

    await admin
      .from('tenant_invoice_payments')
      .update({
        stripe_charge_id: charge?.id ?? null,
        stripe_balance_transaction_id: btx?.id ?? null,
        stripe_fee_cents: btx?.fee ?? null,
        application_fee_cents: appFee,
        net_amount_cents: btx?.net ?? null,
      })
      .eq('id', paymentRowId);
  } catch {
    // Fee mirror is best-effort; payment row already applied invoice balance.
  }
}

function mapTenantCustomerSubscriptionStatus(
  status: Stripe.Subscription.Status,
): Database['public']['Enums']['tenant_customer_subscription_status'] {
  switch (status) {
    case 'incomplete':
      return 'incomplete';
    case 'incomplete_expired':
      return 'incomplete_expired';
    case 'trialing':
      return 'trialing';
    case 'active':
      return 'active';
    case 'past_due':
      return 'past_due';
    case 'canceled':
      return 'canceled';
    case 'unpaid':
      return 'unpaid';
    case 'paused':
      return 'paused';
    default:
      return 'incomplete';
  }
}

async function upsertTenantCustomerStripeCustomer(
  admin: Admin,
  params: { tenantId: string; customerId: string; stripeCustomerId: string },
): Promise<void> {
  const { error } = await admin.from('tenant_customer_stripe_customers').upsert(
    {
      tenant_id: params.tenantId,
      customer_id: params.customerId,
      stripe_customer_id: params.stripeCustomerId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'tenant_id,customer_id' },
  );
  if (error) {
    throw new Error(error.message);
  }
}

/**
 * Upserts a `customer_subscriptions` row from a Stripe Subscription on a
 * connected account (metadata.kind = tenant_customer_subscription).
 */
export async function upsertCustomerSubscriptionFromStripe(
  admin: Admin,
  subscription: Stripe.Subscription,
  connectAccountId: string,
): Promise<void> {
  if (subscription.metadata?.kind !== 'tenant_customer_subscription') return;

  const { data: acc, error: accErr } = await admin
    .from('tenant_stripe_connect_accounts')
    .select('tenant_id')
    .eq('stripe_account_id', connectAccountId)
    .maybeSingle();

  if (accErr || !acc?.tenant_id) return;

  const tenantFromAccount = acc.tenant_id;
  const metaTenant = subscription.metadata?.tenant_id as string | undefined;
  if (metaTenant && metaTenant !== tenantFromAccount) return;

  const tenantId = tenantFromAccount;
  const customerId = subscription.metadata.customer_id as string | undefined;
  const servicePlanId = subscription.metadata.service_plan_id as string | undefined;
  if (!customerId || !servicePlanId) return;

  const stripeCust =
    typeof subscription.customer === 'string'
      ? subscription.customer
      : (subscription.customer?.id ?? null);
  if (stripeCust) {
    await upsertTenantCustomerStripeCustomer(admin, {
      tenantId,
      customerId,
      stripeCustomerId: stripeCust,
    });
  }

  const status = mapTenantCustomerSubscriptionStatus(subscription.status);
  const { start: periodStart, end: periodEnd } = subscriptionPeriodIso(subscription);
  const billingCycleAnchor =
    subscription.billing_cycle_anchor && subscription.billing_cycle_anchor > 0
      ? new Date(subscription.billing_cycle_anchor * 1000).toISOString()
      : null;

  const propertyId = (subscription.metadata?.property_id as string | undefined)?.trim() || null;

  const row: Database['public']['Tables']['customer_subscriptions']['Update'] = {
    tenant_id: tenantId,
    customer_id: customerId,
    service_plan_id: servicePlanId,
    ...(propertyId ? { property_id: propertyId } : {}),
    status,
    stripe_subscription_id: subscription.id,
    current_period_start: periodStart,
    current_period_end: periodEnd,
    cancel_at_period_end: subscription.cancel_at_period_end ?? false,
    billing_cycle_anchor: billingCycleAnchor,
    updated_at: new Date().toISOString(),
  };

  const { data: existing } = await admin
    .from('customer_subscriptions')
    .select('id')
    .eq('stripe_subscription_id', subscription.id)
    .maybeSingle();

  if (existing?.id) {
    const { error } = await admin.from('customer_subscriptions').update(row).eq('id', existing.id);
    if (error) throw new Error(error.message);
    if (status === 'canceled') {
      const { data: saved } = await admin
        .from('customer_subscriptions')
        .select(
          'id, tenant_id, customer_id, property_id, service_plan_id, status, stripe_subscription_id, created_at, current_period_start, current_period_end',
        )
        .eq('id', existing.id)
        .maybeSingle();
      if (saved) await settleWaitingVisits(admin, saved);
    }
    return;
  }

  const insertRow: Database['public']['Tables']['customer_subscriptions']['Insert'] = {
    tenant_id: tenantId,
    customer_id: customerId,
    service_plan_id: servicePlanId,
    ...(propertyId ? { property_id: propertyId } : {}),
    status,
    stripe_subscription_id: subscription.id,
    current_period_start: periodStart,
    current_period_end: periodEnd,
    cancel_at_period_end: subscription.cancel_at_period_end ?? false,
    billing_cycle_anchor: billingCycleAnchor,
  };

  const { error: insErr } = await admin.from('customer_subscriptions').insert(insertRow);

  if (insErr?.code === '23505') {
    return;
  }
  if (insErr) {
    throw new Error(insErr.message);
  }
}

export async function handleTenantCustomerSubscriptionCheckoutCompleted(
  admin: Admin,
  session: Stripe.Checkout.Session,
  stripe: Stripe,
  connectAccountId: string,
): Promise<void> {
  if (session.mode !== 'subscription') return;
  if (session.metadata?.kind !== 'tenant_customer_subscription') return;

  const subId =
    typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
  if (!subId) return;

  const subscription = await retrieveConnectSubscription(stripe, subId, connectAccountId);
  await upsertCustomerSubscriptionFromStripe(admin, subscription, connectAccountId);

  const tenantId = session.metadata.tenant_id as string | undefined;
  const customerId = session.metadata.customer_id as string | undefined;
  const stripeCust =
    typeof session.customer === 'string' ? session.customer : (session.customer?.id ?? null);
  if (tenantId && customerId && stripeCust) {
    await upsertTenantCustomerStripeCustomer(admin, {
      tenantId,
      customerId,
      stripeCustomerId: stripeCust,
    });
  }
}
