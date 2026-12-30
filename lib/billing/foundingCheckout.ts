import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/lib/supabase/database.types';
import { getStripe } from '@/lib/stripe/server';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import { resolvePlatformPriceId } from '@/lib/billing/platformPlans';
import { platformCheckoutTaxParams } from '@/lib/billing/platformAutomaticTax';
import { serverEnv } from '@/lib/env';
import {
  foundingCheckoutMetadata,
  foundingPaidAccessStartsAt,
  isMissingFoundingSchema,
  loadFoundingOffer,
  parseFoundingChoice,
  parseFoundingPlan,
  type FoundingChoice,
  type FoundingPlan,
} from '@/lib/billing/foundingOffer';
import { ensureFoundingHalfCoupon } from '@/lib/billing/foundingCoupon';

type Admin = SupabaseClient<Database>;

export function foundingPrepaidPriceId(plan: FoundingPlan): string | null {
  if (plan === 'starter') return serverEnv.STRIPE_FOUNDING_PREPAID_PRICE_STARTER?.trim() || null;
  return serverEnv.STRIPE_FOUNDING_PREPAID_PRICE_BUSINESS?.trim() || null;
}

async function claimCheckout(
  admin: Admin,
  input: { tenantId: string; token: string; choice: FoundingChoice; plan: FoundingPlan },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await admin.rpc('claim_founding_checkout', {
    p_tenant: input.tenantId,
    p_token: input.token,
    p_choice: input.choice,
    p_plan: input.plan,
  });
  if (error) {
    if (isMissingFoundingSchema(error)) {
      return { ok: false, error: 'The founding offer is not available on this database yet.' };
    }
    return { ok: false, error: error.message };
  }
  const result = data as { ok?: boolean; error?: string } | null;
  if (!result?.ok) {
    if (result?.error === 'in_progress') {
      return { ok: false, error: 'Checkout is already starting. Wait a moment and try again.' };
    }
    if (result?.error === 'already_paid') {
      return { ok: false, error: 'This founding choice is already paid.' };
    }
    return { ok: false, error: 'Could not start founding checkout.' };
  }
  return { ok: true };
}

export async function createFoundingCheckoutUrl(
  admin: Admin,
  input: {
    tenantId: string;
    tenantSlug: string;
    customerEmail: string;
    stripeCustomerId?: string | null;
    plan: string;
    choice: string;
    successUrl: string;
    cancelUrl: string;
    now?: Date;
  },
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (isOutboundSuppressed()) {
    return { ok: false, error: 'Outbound Stripe calls are suppressed.' };
  }
  const plan = parseFoundingPlan(input.plan);
  const choice = parseFoundingChoice(input.choice);
  if (!plan || !choice)
    return { ok: false, error: 'Choose Starter or Business, and one founding option.' };

  const loaded = await loadFoundingOffer(admin, input.tenantId);
  if (loaded.schemaMissing || !loaded.offer) {
    return { ok: false, error: 'This workspace does not have a founding offer.' };
  }

  const stripe = getStripe();
  if (!stripe) return { ok: false, error: 'Stripe is not configured.' };

  const token = randomUUID();
  const claimed = await claimCheckout(admin, {
    tenantId: input.tenantId,
    token,
    choice,
    plan,
  });
  if (!claimed.ok) return claimed;

  const now = input.now ?? new Date();
  const existingCustomerId = input.stripeCustomerId?.trim() || null;
  const metadata = foundingCheckoutMetadata({
    tenantId: input.tenantId,
    tenantSlug: input.tenantSlug,
    plan,
    choice,
  });

  try {
    if (choice === 'prepaid') {
      const priceId = foundingPrepaidPriceId(plan);
      if (!priceId) {
        return { ok: false, error: 'The founding prepaid price is not configured.' };
      }
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          ...(existingCustomerId
            ? { customer: existingCustomerId }
            : { customer_email: input.customerEmail }),
          line_items: [{ price: priceId, quantity: 1 }],
          metadata,
          payment_intent_data: { metadata },
          success_url: `${input.successUrl}${input.successUrl.includes('?') ? '&' : '?'}checkout=success`,
          cancel_url: input.cancelUrl,
          ...platformCheckoutTaxParams(existingCustomerId),
        },
        { idempotencyKey: `founding-prepaid-${input.tenantId}-${token}` },
      );
      if (!session.url) return { ok: false, error: 'Could not start checkout.' };
      await admin
        .from('founding_offers')
        .update({
          prepaid_checkout_session_id: session.id,
          updated_at: now.toISOString(),
        })
        .eq('tenant_id', input.tenantId);
      return { ok: true, url: session.url };
    }

    const monthlyPriceId = resolvePlatformPriceId(plan, { interval: 'month' });
    if (!monthlyPriceId) {
      return { ok: false, error: 'Stripe checkout is not configured for the selected plan.' };
    }
    const coupon = await ensureFoundingHalfCoupon(stripe, { plan, monthlyPriceId });
    if (!coupon.ok) return coupon;

    const paidStarts = foundingPaidAccessStartsAt({
      now,
      freeEndsAt: loaded.offer.free_ends_at,
    });
    const trialEndUnix =
      paidStarts.getTime() > now.getTime() + 60_000
        ? Math.floor(paidStarts.getTime() / 1000)
        : undefined;

    const session = await stripe.checkout.sessions.create(
      {
        mode: 'subscription',
        ...(existingCustomerId
          ? { customer: existingCustomerId }
          : { customer_email: input.customerEmail }),
        payment_method_collection: 'always',
        line_items: [{ price: monthlyPriceId, quantity: 1 }],
        discounts: [{ coupon: coupon.couponId }],
        subscription_data: {
          metadata,
          ...(trialEndUnix ? { trial_end: trialEndUnix } : {}),
        },
        metadata,
        success_url: `${input.successUrl}${input.successUrl.includes('?') ? '&' : '?'}checkout=success`,
        cancel_url: input.cancelUrl,
        ...platformCheckoutTaxParams(existingCustomerId),
      },
      { idempotencyKey: `founding-monthly-${input.tenantId}-${token}` },
    );
    if (!session.url) return { ok: false, error: 'Could not start checkout.' };
    return { ok: true, url: session.url };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not start checkout.',
    };
  }
}

export async function createFoundingYesCheckoutUrl(
  admin: Admin,
  input: {
    tenantId: string;
    tenantSlug: string;
    customerEmail: string;
    stripeCustomerId?: string | null;
    actorUserId: string;
    shownPrice: string;
    priceCents: number;
    successUrl: string;
    cancelUrl: string;
    now?: Date;
  },
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (isOutboundSuppressed()) {
    return { ok: false, error: 'Outbound Stripe calls are suppressed.' };
  }
  const loaded = await loadFoundingOffer(admin, input.tenantId);
  if (loaded.schemaMissing || !loaded.offer) {
    return { ok: false, error: 'This workspace does not have a founding offer.' };
  }
  const plan = parseFoundingPlan(loaded.offer.plan);
  if (!plan) return { ok: false, error: 'The founding plan is missing.' };

  const stripe = getStripe();
  if (!stripe) return { ok: false, error: 'Stripe is not configured.' };

  const token = randomUUID();
  const { data, error } = await admin.rpc('claim_founding_yes', {
    p_tenant: input.tenantId,
    p_token: token,
  });
  if (error) {
    if (isMissingFoundingSchema(error)) {
      return { ok: false, error: 'The founding offer is not available on this database yet.' };
    }
    return { ok: false, error: error.message };
  }
  const claimed = data as { ok?: boolean; error?: string } | null;
  if (!claimed?.ok) {
    if (claimed?.error === 'in_progress') {
      return {
        ok: false,
        error: 'A continue request is already starting. Wait a moment and try again.',
      };
    }
    if (claimed?.error === 'already_yes') {
      return { ok: false, error: 'This workspace already chose to continue.' };
    }
    return { ok: false, error: 'Could not start the continue checkout.' };
  }

  const monthlyPriceId = resolvePlatformPriceId(plan, { interval: 'month' });
  if (!monthlyPriceId) {
    return { ok: false, error: 'Stripe checkout is not configured for the selected plan.' };
  }

  const now = input.now ?? new Date();
  const offerEnds = loaded.offer.offer_ends_at ? new Date(loaded.offer.offer_ends_at) : null;
  const early =
    offerEnds && !Number.isNaN(offerEnds.getTime()) && offerEnds.getTime() > now.getTime() + 60_000;
  const existingCustomerId = input.stripeCustomerId?.trim() || null;
  const metadata = foundingCheckoutMetadata({
    tenantId: input.tenantId,
    tenantSlug: input.tenantSlug,
    plan,
    choice: 'continue_yes',
  });

  await admin
    .from('founding_offers')
    .update({
      continue_yes_by: input.actorUserId,
      continue_yes_price_cents: input.priceCents,
      continue_yes_shown_price: input.shownPrice,
      updated_at: now.toISOString(),
    })
    .eq('tenant_id', input.tenantId);

  if (loaded.offer.choice === 'monthly_half' && loaded.offer.stripe_subscription_id && early) {
    try {
      if (loaded.offer.stripe_schedule_id) {
        await stripe.subscriptionSchedules.release(loaded.offer.stripe_schedule_id);
      } else {
        await stripe.subscriptions.update(loaded.offer.stripe_subscription_id, {
          cancel_at: null,
        } as Stripe.SubscriptionUpdateParams);
      }
      await admin
        .from('founding_offers')
        .update({
          continue_yes_at: now.toISOString(),
          status: 'continued',
          stripe_schedule_id: null,
          updated_at: now.toISOString(),
        })
        .eq('tenant_id', input.tenantId);
      return {
        ok: true,
        url: `${input.successUrl}${input.successUrl.includes('?') ? '&' : '?'}founding=continued`,
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Could not keep the subscription after the founding months.',
      };
    }
  }

  try {
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'subscription',
        ...(existingCustomerId
          ? { customer: existingCustomerId }
          : { customer_email: input.customerEmail }),
        payment_method_collection: 'always',
        line_items: [{ price: monthlyPriceId, quantity: 1 }],
        subscription_data: {
          metadata,
          ...(early && offerEnds ? { trial_end: Math.floor(offerEnds.getTime() / 1000) } : {}),
        },
        metadata,
        success_url: `${input.successUrl}${input.successUrl.includes('?') ? '&' : '?'}checkout=success`,
        cancel_url: input.cancelUrl,
        ...platformCheckoutTaxParams(existingCustomerId),
      },
      { idempotencyKey: `founding-yes-${input.tenantId}-${token}` },
    );
    if (!session.url) return { ok: false, error: 'Could not start checkout.' };
    return { ok: true, url: session.url };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not start checkout.',
    };
  }
}
