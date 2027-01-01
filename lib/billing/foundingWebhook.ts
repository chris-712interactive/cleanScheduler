import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/lib/supabase/database.types';
import { writeTenantBillingAccount } from '@/lib/billing/writeTenantBillingAccount';
import { resolveStripeResourceId } from '@/lib/billing/syncTenantPlatformSubscription';
import { recordPlatformAuditEvent } from '@/lib/audit/recordPlatformAuditEvent';
import {
  foundingOfferEndsAt,
  foundingPaidAccessStartsAt,
  isFoundingCheckoutKind,
  loadFoundingOffer,
  parseFoundingPlan,
} from '@/lib/billing/foundingOffer';
import {
  createFoundingMonthlySchedule,
  releaseFoundingScheduleForYes,
} from '@/lib/billing/foundingSchedule';
import { getStripe } from '@/lib/stripe/server';

type Admin = SupabaseClient<Database>;

async function findFoundingOfferForInvoice(
  admin: Admin,
  invoice: Stripe.Invoice,
  subscriptionId: string | null,
) {
  if (subscriptionId) {
    const { data } = await admin
      .from('founding_offers')
      .select('*')
      .eq('stripe_subscription_id', subscriptionId)
      .maybeSingle();
    if (data) return data;
    const { data: continued } = await admin
      .from('founding_offers')
      .select('*')
      .eq('continue_subscription_id', subscriptionId)
      .maybeSingle();
    if (continued) return continued;
  }
  const tenantId = foundingInvoiceMetadata(invoice).tenant_id?.trim();
  if (tenantId) {
    const loaded = await loadFoundingOffer(admin, tenantId);
    if (loaded.offer) return loaded.offer;
  }
  const customerId = resolveStripeResourceId(invoice.customer);
  if (!customerId) return null;
  const { data: billing } = await admin
    .from('tenant_billing_accounts')
    .select('tenant_id')
    .eq('stripe_customer_id', customerId)
    .maybeSingle();
  if (!billing?.tenant_id) return null;
  const loaded = await loadFoundingOffer(admin, billing.tenant_id);
  return loaded.offer;
}

export async function foundingMonthlyAwaitingFirstPayment(
  admin: Admin,
  subscription: Stripe.Subscription,
): Promise<boolean> {
  const tenantId = subscription.metadata?.tenant_id?.trim();
  if (!tenantId) return false;
  const loaded = await loadFoundingOffer(admin, tenantId);
  if (loaded.schemaMissing || !loaded.offer) return false;
  const monthly =
    subscription.metadata?.founding_choice === 'monthly_half' ||
    loaded.offer.choice === 'monthly_half';
  return monthly && !loaded.offer.first_paid_at;
}

function foundingInvoiceMetadata(invoice: Stripe.Invoice): Record<string, string> {
  const parent = (
    invoice as Stripe.Invoice & {
      parent?: { subscription_details?: { metadata?: Record<string, string> | null } };
    }
  ).parent;
  return parent?.subscription_details?.metadata ?? invoice.metadata ?? {};
}

function foundingInvoiceIsFirstMonthlyPayment(invoice: Stripe.Invoice): boolean {
  const metadata = foundingInvoiceMetadata(invoice);
  return metadata.founding_choice === 'monthly_half';
}

function foundingInvoiceIsContinuePayment(invoice: Stripe.Invoice): boolean {
  return foundingInvoiceMetadata(invoice).founding_choice === 'continue_yes';
}

function foundingInvoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const direct = resolveStripeResourceId(
    (invoice as Stripe.Invoice & { subscription?: string | { id: string } | null }).subscription,
  );
  if (direct) return direct;
  const parent = (
    invoice as Stripe.Invoice & {
      parent?: { subscription_details?: { subscription?: string | { id: string } | null } };
    }
  ).parent;
  return resolveStripeResourceId(parent?.subscription_details?.subscription);
}

function paidStartAndEnd(offerFreeEndsAt: string | null, now: Date): { start: Date; end: Date } {
  const start = foundingPaidAccessStartsAt({ now, freeEndsAt: offerFreeEndsAt });
  return { start, end: foundingOfferEndsAt(start) };
}

async function alertExtraCharge(
  admin: Admin,
  tenantId: string,
  detail: string,
  now: Date,
): Promise<void> {
  await admin
    .from('founding_offers')
    .update({
      extra_charge_alert_at: now.toISOString(),
      extra_charge_alert_detail: detail.slice(0, 500),
      updated_at: now.toISOString(),
    })
    .eq('tenant_id', tenantId);
  await recordPlatformAuditEvent(admin, {
    actorUserId: '00000000-0000-4000-8000-000000000000',
    action: 'tenant.founding_extra_charge',
    targetTenantId: tenantId,
    payload: { detail },
  });
}

async function activatePrepaid(
  admin: Admin,
  stripe: Stripe,
  input: {
    tenantId: string;
    plan: 'starter' | 'business';
    sessionId: string;
    paymentIntentId: string | null;
    customerId: string | null;
    now: Date;
  },
): Promise<void> {
  const loaded = await loadFoundingOffer(admin, input.tenantId);
  if (!loaded.offer) return;

  if (loaded.offer.first_paid_at && loaded.offer.choice === 'prepaid') {
    if (
      input.paymentIntentId &&
      loaded.offer.prepaid_payment_intent_id &&
      input.paymentIntentId !== loaded.offer.prepaid_payment_intent_id
    ) {
      try {
        await stripe.refunds.create({ payment_intent: input.paymentIntentId });
      } catch {
        // Alert even if the automatic refund fails. A person still has to check.
      }
      await alertExtraCharge(
        admin,
        input.tenantId,
        `Second prepaid payment ${input.paymentIntentId} arrived after ${loaded.offer.prepaid_payment_intent_id}. Refund the extra charge.`,
        input.now,
      );
    }
    return;
  }

  const { start, end } = paidStartAndEnd(loaded.offer.free_ends_at, input.now);
  const stillFree = start.getTime() > input.now.getTime();

  await admin
    .from('founding_offers')
    .update({
      choice: 'prepaid',
      plan: input.plan,
      paid_started_at: input.now.toISOString(),
      first_paid_at: input.now.toISOString(),
      first_payment_pending_at: null,
      offer_ends_at: end.toISOString(),
      prepaid_checkout_session_id: input.sessionId,
      checkout_session_id: input.sessionId,
      prepaid_payment_intent_id: input.paymentIntentId,
      status: 'paid',
      checkout_claim_token: null,
      updated_at: input.now.toISOString(),
    })
    .eq('tenant_id', input.tenantId);

  await writeTenantBillingAccount(admin, input.tenantId, {
    status: stillFree ? 'trialing' : 'active',
    platform_plan: input.plan,
    billing_interval: 'month',
    stripe_customer_id: input.customerId,
    stripe_subscription_id: null,
    activated_at: input.now.toISOString(),
    canceled_at: null,
  });

  if (!stillFree) {
    await admin.from('tenants').update({ is_active: true }).eq('id', input.tenantId);
  }
  const { convertFoundingCardControls } = await import('@/lib/billing/foundingCardSafeguards');
  await convertFoundingCardControls(admin, input.tenantId);
}

async function completeMonthlySetup(
  admin: Admin,
  stripe: Stripe,
  session: Stripe.Checkout.Session,
  now: Date,
): Promise<void> {
  const tenantId = session.metadata?.tenant_id?.trim();
  const plan = parseFoundingPlan(session.metadata?.platform_plan);
  if (!tenantId || !plan) return;
  const loaded = await loadFoundingOffer(admin, tenantId);
  if (!loaded.offer) return;

  const customerId = resolveStripeResourceId(session.customer);
  const setupIntentId = resolveStripeResourceId(session.setup_intent);
  if (!customerId || !setupIntentId) return;

  const setupIntent = await stripe.setupIntents.retrieve(setupIntentId);
  if (setupIntent.status !== 'succeeded') {
    throw new Error('Founding card setup is not confirmed.');
  }
  const paymentMethodId = resolveStripeResourceId(setupIntent.payment_method);
  if (!paymentMethodId) return;

  await stripe.customers.update(customerId, {
    invoice_settings: { default_payment_method: paymentMethodId },
  });

  if (session.metadata?.founding_choice === 'continue_yes') {
    if (loaded.offer.stripe_schedule_id) {
      await releaseFoundingScheduleForYes(stripe, loaded.offer.stripe_schedule_id);
    }
    await admin
      .from('founding_offers')
      .update({
        stripe_payment_method_id: paymentMethodId,
        continue_yes_at: now.toISOString(),
        continue_yes_by: session.metadata.founding_yes_by ?? loaded.offer.continue_yes_by,
        continue_yes_price_cents: session.metadata.founding_yes_price_cents
          ? Number(session.metadata.founding_yes_price_cents)
          : loaded.offer.continue_yes_price_cents,
        continue_yes_shown_price:
          session.metadata.founding_yes_shown_price ?? loaded.offer.continue_yes_shown_price,
        status: 'continued',
        stripe_schedule_id: null,
        yes_claim_token: null,
        yes_checkout_session_id: null,
        yes_checkout_session_expires_at: null,
        updated_at: now.toISOString(),
      })
      .eq('tenant_id', tenantId);
    return;
  }

  const created = await createFoundingMonthlySchedule(stripe, {
    customerId,
    plan,
    paymentMethodId,
    tenantId,
    tenantSlug: session.metadata?.tenant_slug ?? '',
    freeEndsAt: loaded.offer.free_ends_at,
    existingScheduleId: loaded.offer.stripe_schedule_id,
    existingSubscriptionId: loaded.offer.stripe_subscription_id,
    now,
  });
  if (!created.ok) {
    throw new Error(created.error);
  }

  const { start, end } = paidStartAndEnd(loaded.offer.free_ends_at, now);
  const stillFree = start.getTime() > now.getTime();
  let subscriptionStatus: string | null = null;
  if (created.subscriptionId) {
    const subscription = await stripe.subscriptions.retrieve(created.subscriptionId);
    subscriptionStatus = subscription.status;
  }
  const paymentPending =
    !stillFree && subscriptionStatus !== 'active' && Boolean(created.subscriptionId);

  await admin
    .from('founding_offers')
    .update({
      choice: 'monthly_half',
      plan,
      offer_ends_at: loaded.offer.offer_ends_at ?? end.toISOString(),
      stripe_schedule_id: created.scheduleId,
      stripe_subscription_id: created.subscriptionId,
      stripe_payment_method_id: paymentMethodId,
      first_payment_pending_at: paymentPending
        ? (loaded.offer.first_payment_pending_at ?? now.toISOString())
        : loaded.offer.first_payment_pending_at,
      status: loaded.offer.first_paid_at ? 'paid' : 'checkout_pending',
      checkout_claim_token: null,
      updated_at: now.toISOString(),
    })
    .eq('tenant_id', tenantId);

  await writeTenantBillingAccount(admin, tenantId, {
    status: 'trialing',
    platform_plan: plan,
    billing_interval: 'month',
    stripe_customer_id: customerId,
    stripe_subscription_id: created.subscriptionId,
    canceled_at: null,
  });
}

export async function handleFoundingCheckoutCompleted(
  admin: Admin,
  stripe: Stripe,
  session: Stripe.Checkout.Session,
  now: Date = new Date(),
): Promise<boolean> {
  if (!isFoundingCheckoutKind(session.metadata?.checkout_kind)) return false;
  const tenantId = session.metadata?.tenant_id?.trim();
  if (!tenantId) return true;

  const choice = session.metadata?.founding_choice;
  const plan = parseFoundingPlan(session.metadata?.platform_plan);
  const customerId = resolveStripeResourceId(session.customer);

  if (session.mode === 'payment' && choice === 'prepaid' && plan) {
    if (session.payment_status !== 'paid') return true;
    await activatePrepaid(admin, stripe, {
      tenantId,
      plan,
      sessionId: session.id,
      paymentIntentId: resolveStripeResourceId(session.payment_intent),
      customerId,
      now,
    });
    return true;
  }

  if (session.mode === 'setup') {
    await completeMonthlySetup(admin, stripe, session, now);
    return true;
  }

  if (session.mode === 'subscription') {
    const subId = resolveStripeResourceId(session.subscription);
    if (!subId) return true;
    const subscription = await stripe.subscriptions.retrieve(subId);
    await handleFoundingSubscription(admin, stripe, subscription, now);
    return true;
  }

  return true;
}

export async function handleFoundingInvoicePaid(
  admin: Admin,
  invoice: Stripe.Invoice,
  now: Date = new Date(),
): Promise<void> {
  const subscriptionId = foundingInvoiceSubscriptionId(invoice);
  if (invoice.status !== 'paid') return;
  if ((invoice.amount_paid ?? 0) <= 0) return;
  const data = await findFoundingOfferForInvoice(admin, invoice, subscriptionId);
  if (
    foundingInvoiceIsContinuePayment(invoice) ||
    data?.continue_subscription_id === subscriptionId
  ) {
    return;
  }
  if (!data || data.choice !== 'monthly_half') {
    if (foundingInvoiceIsFirstMonthlyPayment(invoice)) {
      throw new Error('Founding invoice arrived before the offer could be matched.');
    }
    return;
  }

  const { start } = paidStartAndEnd(data.free_ends_at, now);
  const stillFree = start.getTime() > now.getTime();
  await admin
    .from('founding_offers')
    .update({
      first_paid_at: data.first_paid_at ?? now.toISOString(),
      paid_started_at: data.paid_started_at ?? now.toISOString(),
      first_payment_pending_at: null,
      status: data.continue_yes_at ? 'continued' : 'paid',
      updated_at: now.toISOString(),
    })
    .eq('tenant_id', data.tenant_id);

  if (!stillFree) {
    await writeTenantBillingAccount(admin, data.tenant_id, {
      status: 'active',
      platform_plan: data.plan === 'business' ? 'business' : 'starter',
      billing_interval: 'month',
      stripe_subscription_id: data.stripe_subscription_id ?? subscriptionId,
      activated_at: now.toISOString(),
      canceled_at: null,
    });
    await admin.from('tenants').update({ is_active: true }).eq('id', data.tenant_id);
  }
  const { convertFoundingCardControls } = await import('@/lib/billing/foundingCardSafeguards');
  await convertFoundingCardControls(admin, data.tenant_id);
  if (subscriptionId && !data.stripe_subscription_id) {
    await admin
      .from('founding_offers')
      .update({
        stripe_subscription_id: subscriptionId,
        updated_at: now.toISOString(),
      })
      .eq('tenant_id', data.tenant_id)
      .is('stripe_subscription_id', null);
  }
}

export async function handleFoundingInvoicePaymentFailed(
  admin: Admin,
  invoice: Stripe.Invoice,
  now: Date = new Date(),
): Promise<void> {
  const subscriptionId = foundingInvoiceSubscriptionId(invoice);
  if (!subscriptionId) return;
  const { data } = await admin
    .from('founding_offers')
    .select('tenant_id, choice, first_paid_at')
    .eq('stripe_subscription_id', subscriptionId)
    .maybeSingle();
  if (!data || data.choice !== 'monthly_half') return;
  if (data.first_paid_at) return;
  await admin
    .from('founding_offers')
    .update({
      first_payment_pending_at: now.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq('tenant_id', data.tenant_id);
}

export async function handleFoundingSubscription(
  admin: Admin,
  stripe: Stripe,
  subscription: Stripe.Subscription,
  now: Date = new Date(),
): Promise<void> {
  const tenantId = subscription.metadata?.tenant_id?.trim();
  if (!tenantId) return;
  const loaded = await loadFoundingOffer(admin, tenantId);
  if (loaded.schemaMissing || !loaded.offer) return;

  const foundingChoice = subscription.metadata?.founding_choice;
  if (foundingChoice === 'continue_yes') {
    const recordedContinueId = loaded.offer.continue_subscription_id;
    if (recordedContinueId && recordedContinueId !== subscription.id) {
      const recorded = await stripe.subscriptions.retrieve(recordedContinueId);
      const recordedLive =
        recorded.status !== 'canceled' && recorded.status !== 'incomplete_expired';
      if (recordedLive) {
        try {
          await stripe.subscriptions.cancel(subscription.id);
        } catch {
          // Alert below.
        }
        await alertExtraCharge(
          admin,
          tenantId,
          `Second continue subscription ${subscription.id} arrived. It was canceled. Check for a refund.`,
          now,
        );
        return;
      }
    }
    if (subscription.status !== 'incomplete_expired') {
      await admin
        .from('founding_offers')
        .update({
          continue_subscription_id: subscription.id,
          updated_at: now.toISOString(),
        })
        .eq('tenant_id', tenantId);
    }
    if (subscription.status === 'incomplete' || subscription.status === 'incomplete_expired') {
      return;
    }
    if (subscription.status !== 'active' && subscription.status !== 'trialing') {
      return;
    }
    await admin
      .from('founding_offers')
      .update({
        continue_yes_at: loaded.offer.continue_yes_at ?? now.toISOString(),
        continue_yes_by: subscription.metadata?.founding_yes_by ?? loaded.offer.continue_yes_by,
        continue_yes_price_cents: subscription.metadata?.founding_yes_price_cents
          ? Number(subscription.metadata.founding_yes_price_cents)
          : loaded.offer.continue_yes_price_cents,
        continue_yes_shown_price:
          subscription.metadata?.founding_yes_shown_price ?? loaded.offer.continue_yes_shown_price,
        status: 'continued',
        stripe_subscription_id: subscription.id,
        continue_subscription_id: subscription.id,
        yes_claim_token: null,
        yes_checkout_session_id: null,
        yes_checkout_session_expires_at: null,
        updated_at: now.toISOString(),
      })
      .eq('tenant_id', tenantId);
    await writeTenantBillingAccount(admin, tenantId, {
      status: subscription.status === 'trialing' ? 'trialing' : 'active',
      stripe_subscription_id: subscription.id,
      activated_at: now.toISOString(),
      canceled_at: null,
    });
    await admin.from('tenants').update({ is_active: true }).eq('id', tenantId);
    return;
  }

  if (foundingChoice !== 'monthly_half' && loaded.offer.choice !== 'monthly_half') return;
  if (subscription.status === 'canceled') return;

  if (
    loaded.offer.stripe_subscription_id &&
    loaded.offer.stripe_subscription_id !== subscription.id
  ) {
    try {
      await stripe.subscriptions.cancel(subscription.id);
    } catch {
      // Alert below.
    }
    await alertExtraCharge(
      admin,
      tenantId,
      `Second founding subscription ${subscription.id} arrived. It was canceled. Check for a refund.`,
      now,
    );
    return;
  }

  await admin
    .from('founding_offers')
    .update({
      stripe_subscription_id: subscription.id,
      stripe_schedule_id:
        typeof subscription.schedule === 'string'
          ? subscription.schedule
          : (subscription.schedule?.id ?? loaded.offer.stripe_schedule_id),
      first_payment_pending_at:
        !loaded.offer.first_paid_at &&
        (subscription.status === 'incomplete' ||
          subscription.status === 'past_due' ||
          subscription.status === 'unpaid')
          ? (loaded.offer.first_payment_pending_at ?? now.toISOString())
          : loaded.offer.first_payment_pending_at,
      updated_at: now.toISOString(),
    })
    .eq('tenant_id', tenantId);
}

export async function handleFoundingPrepaidRefund(
  admin: Admin,
  input: {
    paymentIntentId: string | null;
    amountRefunded?: number | null;
    amountCaptured?: number | null;
    fullyRefunded?: boolean | null;
  },
  now: Date = new Date(),
): Promise<void> {
  if (!input.paymentIntentId) return;
  const { data, error } = await admin
    .from('founding_offers')
    .select('tenant_id, choice, status, continue_yes_at')
    .eq('prepaid_payment_intent_id', input.paymentIntentId)
    .maybeSingle();
  if (error || !data || data.choice !== 'prepaid') return;
  if (data.continue_yes_at || data.status === 'continued') return;

  const full =
    input.fullyRefunded === true ||
    (typeof input.amountRefunded === 'number' &&
      typeof input.amountCaptured === 'number' &&
      input.amountCaptured > 0 &&
      input.amountRefunded >= input.amountCaptured);
  if (!full) return;

  await admin
    .from('founding_offers')
    .update({
      status: 'refunded',
      refunded_at: now.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq('tenant_id', data.tenant_id);

  await writeTenantBillingAccount(admin, data.tenant_id, {
    status: 'canceled',
    canceled_at: now.toISOString(),
    stripe_subscription_id: null,
  });
  await admin.from('tenants').update({ is_active: false }).eq('id', data.tenant_id);
}

export async function foundingShouldSkipSubscriptionListSync(
  admin: Admin,
  tenantId: string,
): Promise<boolean> {
  const loaded = await loadFoundingOffer(admin, tenantId);
  const offer = loaded.offer;
  if (!offer) return false;
  if (offer.choice === 'prepaid' && offer.first_paid_at && !offer.continue_yes_at) {
    return true;
  }
  return false;
}

export function foundingStripeOrNull(): Stripe | null {
  return getStripe();
}
