import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/lib/supabase/database.types';
import { writeTenantBillingAccount } from '@/lib/billing/writeTenantBillingAccount';
import { resolveStripeResourceId } from '@/lib/billing/syncTenantPlatformSubscription';
import {
  foundingOfferEndsAt,
  foundingPaidAccessStartsAt,
  isFoundingCheckoutKind,
  loadFoundingOffer,
  parseFoundingPlan,
} from '@/lib/billing/foundingOffer';
import {
  attachFoundingMonthlyScheduleFailClosed,
  foundingPlanFromSubscription,
} from '@/lib/billing/foundingSchedule';
import { getStripe } from '@/lib/stripe/server';

type Admin = SupabaseClient<Database>;

function paidStartAndEnd(offerFreeEndsAt: string | null, now: Date): { start: Date; end: Date } {
  const start = foundingPaidAccessStartsAt({ now, freeEndsAt: offerFreeEndsAt });
  return { start, end: foundingOfferEndsAt(start) };
}

async function activatePrepaid(
  admin: Admin,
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
  if (loaded.offer.paid_started_at && loaded.offer.choice === 'prepaid') return;

  const { start, end } = paidStartAndEnd(loaded.offer.free_ends_at, input.now);
  const stillFree = start.getTime() > input.now.getTime();

  await admin
    .from('founding_offers')
    .update({
      choice: 'prepaid',
      plan: input.plan,
      paid_started_at: input.now.toISOString(),
      offer_ends_at: end.toISOString(),
      prepaid_checkout_session_id: input.sessionId,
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
    activated_at: stillFree ? null : input.now.toISOString(),
    canceled_at: null,
  });

  if (!stillFree) {
    await admin.from('tenants').update({ is_active: true }).eq('id', input.tenantId);
  }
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
    await activatePrepaid(admin, {
      tenantId,
      plan,
      sessionId: session.id,
      paymentIntentId: resolveStripeResourceId(session.payment_intent),
      customerId,
      now,
    });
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
        status: 'continued',
        stripe_subscription_id: subscription.id,
        yes_claim_token: null,
        updated_at: now.toISOString(),
      })
      .eq('tenant_id', tenantId);
    await admin.from('tenants').update({ is_active: true }).eq('id', tenantId);
    return;
  }

  if (foundingChoice !== 'monthly_half' && loaded.offer.choice !== 'monthly_half') return;

  if (subscription.status === 'incomplete' || subscription.status === 'incomplete_expired') {
    return;
  }
  if (subscription.status === 'canceled') {
    return;
  }

  const plan = foundingPlanFromSubscription(subscription) ?? parseFoundingPlan(loaded.offer.plan);
  if (!plan) return;

  if (loaded.offer.continue_yes_at || loaded.offer.status === 'continued') {
    return;
  }

  const attached = await attachFoundingMonthlyScheduleFailClosed(stripe, {
    subscriptionId: subscription.id,
    plan,
    existingScheduleId: loaded.offer.stripe_schedule_id,
    trialEndUnix: subscription.trial_end,
  });
  if (!attached.ok) {
    return;
  }

  const { start, end } = paidStartAndEnd(loaded.offer.free_ends_at, now);
  await admin
    .from('founding_offers')
    .update({
      choice: 'monthly_half',
      plan,
      paid_started_at: loaded.offer.paid_started_at ?? now.toISOString(),
      offer_ends_at: loaded.offer.offer_ends_at ?? end.toISOString(),
      stripe_subscription_id: subscription.id,
      stripe_schedule_id: attached.scheduleId,
      status: 'paid',
      checkout_claim_token: null,
      updated_at: now.toISOString(),
    })
    .eq('tenant_id', tenantId);

  void start;
}

export async function handleFoundingPrepaidRefund(
  admin: Admin,
  paymentIntentId: string | null,
  now: Date = new Date(),
): Promise<void> {
  if (!paymentIntentId) return;
  const { data, error } = await admin
    .from('founding_offers')
    .select('tenant_id, choice, status')
    .eq('prepaid_payment_intent_id', paymentIntentId)
    .maybeSingle();
  if (error || !data || data.choice !== 'prepaid') return;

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
  if (offer.choice === 'prepaid' && offer.paid_started_at && !offer.continue_yes_at) {
    return true;
  }
  return false;
}

export function foundingStripeOrNull(): Stripe | null {
  return getStripe();
}
