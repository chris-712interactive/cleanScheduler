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
  isMissingFoundingSchema,
  loadFoundingOffer,
  parseFoundingChoice,
  parseFoundingPlan,
  type FoundingChoice,
  type FoundingPlan,
} from '@/lib/billing/foundingOffer';
import { ensureFoundingHalfCoupon } from '@/lib/billing/foundingCoupon';
import {
  foundingMonthlyPriceMatches,
  foundingPrepaidPriceMatches,
} from '@/lib/billing/foundingPrices';
import { releaseFoundingScheduleForYes } from '@/lib/billing/foundingSchedule';

type Admin = SupabaseClient<Database>;

export function foundingPrepaidPriceId(plan: FoundingPlan): string | null {
  if (plan === 'starter') return serverEnv.STRIPE_FOUNDING_PREPAID_PRICE_STARTER?.trim() || null;
  return serverEnv.STRIPE_FOUNDING_PREPAID_PRICE_BUSINESS?.trim() || null;
}

async function claimCheckout(
  admin: Admin,
  input: { tenantId: string; token: string; choice: FoundingChoice; plan: FoundingPlan },
): Promise<{ ok: true; sessionId: string | null } | { ok: false; error: string }> {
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
  const result = data as {
    ok?: boolean;
    error?: string;
    checkout_session_id?: string | null;
  } | null;
  if (!result?.ok) {
    if (result?.error === 'in_progress') {
      return { ok: false, error: 'Checkout is already open. Finish or wait for that session.' };
    }
    if (result?.error === 'already_paid') {
      return { ok: false, error: 'This founding choice is already paid.' };
    }
    return { ok: false, error: 'Could not start founding checkout.' };
  }
  return { ok: true, sessionId: result.checkout_session_id ?? null };
}

async function releaseClaim(admin: Admin, tenantId: string, token: string): Promise<void> {
  await admin.rpc('release_founding_checkout', { p_tenant: tenantId, p_token: token });
}

async function reuseOpenSession(
  stripe: Stripe,
  sessionId: string | null | undefined,
): Promise<string | null> {
  if (!sessionId) return null;
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.status === 'open' && session.url) return session.url;
    if (session.status === 'open') {
      await stripe.checkout.sessions.expire(sessionId);
    }
  } catch {
    // Create a new session below.
  }
  return null;
}

async function assertPrepaidPrice(stripe: Stripe, plan: FoundingPlan, priceId: string) {
  const price = await stripe.prices.retrieve(priceId);
  if (
    !foundingPrepaidPriceMatches(
      {
        id: price.id,
        unit_amount: price.unit_amount,
        currency: price.currency,
        type: price.type,
        recurring: price.recurring,
      },
      plan,
    )
  ) {
    throw new Error('The founding prepaid price is not the expected one-time USD amount.');
  }
}

async function assertMonthlyPrice(stripe: Stripe, plan: FoundingPlan, priceId: string) {
  const price = await stripe.prices.retrieve(priceId);
  if (
    !foundingMonthlyPriceMatches(
      {
        id: price.id,
        unit_amount: price.unit_amount,
        currency: price.currency,
        type: price.type,
        recurring: price.recurring,
      },
      plan,
    )
  ) {
    throw new Error('The monthly plan price is not the expected recurring USD amount.');
  }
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
  if (!plan || !choice) {
    return { ok: false, error: 'Choose Starter or Business, and one founding option.' };
  }

  const loaded = await loadFoundingOffer(admin, input.tenantId);
  if (loaded.schemaMissing || !loaded.offer) {
    return { ok: false, error: 'This workspace does not have a founding offer.' };
  }
  if (loaded.offer.paid_started_at) {
    return { ok: false, error: 'This founding choice is already paid.' };
  }

  const stripe = getStripe();
  if (!stripe) return { ok: false, error: 'Stripe is not configured.' };

  const reused = await reuseOpenSession(
    stripe,
    loaded.offer.checkout_session_id ?? loaded.offer.prepaid_checkout_session_id,
  );
  if (reused) return { ok: true, url: reused };

  const token = randomUUID();
  const claimed = await claimCheckout(admin, {
    tenantId: input.tenantId,
    token,
    choice,
    plan,
  });
  if (!claimed.ok) {
    const again = await loadFoundingOffer(admin, input.tenantId);
    const url = await reuseOpenSession(
      stripe,
      again.offer?.checkout_session_id ?? again.offer?.prepaid_checkout_session_id,
    );
    if (url) return { ok: true, url };
    return claimed;
  }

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
        await releaseClaim(admin, input.tenantId, token);
        return { ok: false, error: 'The founding prepaid price is not configured.' };
      }
      await assertPrepaidPrice(stripe, plan, priceId);
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          ...(existingCustomerId
            ? { customer: existingCustomerId }
            : { customer_email: input.customerEmail, customer_creation: 'always' }),
          line_items: [{ price: priceId, quantity: 1 }],
          metadata,
          payment_intent_data: { metadata },
          success_url: `${input.successUrl}${input.successUrl.includes('?') ? '&' : '?'}checkout=success`,
          cancel_url: input.cancelUrl,
          ...platformCheckoutTaxParams(existingCustomerId),
        },
        { idempotencyKey: `founding-prepaid-${input.tenantId}` },
      );
      if (!session.url) {
        await releaseClaim(admin, input.tenantId, token);
        return { ok: false, error: 'Could not start checkout.' };
      }
      await admin
        .from('founding_offers')
        .update({
          prepaid_checkout_session_id: session.id,
          checkout_session_id: session.id,
          checkout_session_expires_at: session.expires_at
            ? new Date(session.expires_at * 1000).toISOString()
            : null,
          updated_at: now.toISOString(),
        })
        .eq('tenant_id', input.tenantId);
      return { ok: true, url: session.url };
    }

    const monthlyPriceId = resolvePlatformPriceId(plan, { interval: 'month' });
    if (!monthlyPriceId) {
      await releaseClaim(admin, input.tenantId, token);
      return { ok: false, error: 'Stripe checkout is not configured for the selected plan.' };
    }
    await assertMonthlyPrice(stripe, plan, monthlyPriceId);
    const coupon = await ensureFoundingHalfCoupon(stripe, { plan, monthlyPriceId });
    if (!coupon.ok) {
      await releaseClaim(admin, input.tenantId, token);
      return coupon;
    }

    const session = await stripe.checkout.sessions.create(
      {
        mode: 'setup',
        ...(existingCustomerId
          ? { customer: existingCustomerId }
          : { customer_email: input.customerEmail, customer_creation: 'always' }),
        payment_method_types: ['card'],
        metadata,
        success_url: `${input.successUrl}${input.successUrl.includes('?') ? '&' : '?'}checkout=success`,
        cancel_url: input.cancelUrl,
      },
      { idempotencyKey: `founding-setup-${input.tenantId}` },
    );
    if (!session.url) {
      await releaseClaim(admin, input.tenantId, token);
      return { ok: false, error: 'Could not start checkout.' };
    }
    await admin
      .from('founding_offers')
      .update({
        checkout_session_id: session.id,
        checkout_session_expires_at: session.expires_at
          ? new Date(session.expires_at * 1000).toISOString()
          : null,
        updated_at: now.toISOString(),
      })
      .eq('tenant_id', input.tenantId);
    return { ok: true, url: session.url };
  } catch (error) {
    await releaseClaim(admin, input.tenantId, token);
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not start checkout.',
    };
  }
}

async function customerHasWorkingCard(
  stripe: Stripe,
  customerId: string | null | undefined,
  paymentMethodId: string | null | undefined,
): Promise<boolean> {
  const pmId = paymentMethodId?.trim();
  if (pmId) {
    try {
      const pm = await stripe.paymentMethods.retrieve(pmId);
      const expMonth = pm.card?.exp_month;
      const expYear = pm.card?.exp_year;
      if (!expMonth || !expYear) return false;
      const expires = new Date(Date.UTC(expYear, expMonth, 1));
      return expires.getTime() > Date.now();
    } catch {
      return false;
    }
  }
  if (!customerId) return false;
  try {
    const customer = await stripe.customers.retrieve(customerId);
    if (customer.deleted) return false;
    const defaultPm =
      typeof customer.invoice_settings?.default_payment_method === 'string'
        ? customer.invoice_settings.default_payment_method
        : customer.invoice_settings?.default_payment_method?.id;
    return customerHasWorkingCard(stripe, null, defaultPm ?? null);
  } catch {
    return false;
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

  const reused = await reuseOpenSession(stripe, loaded.offer.yes_checkout_session_id);
  if (reused) return { ok: true, url: reused };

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
  const claimed = data as {
    ok?: boolean;
    error?: string;
    checkout_session_id?: string | null;
  } | null;
  if (!claimed?.ok) {
    const url = await reuseOpenSession(stripe, claimed?.checkout_session_id);
    if (url) return { ok: true, url };
    if (claimed?.error === 'in_progress') {
      return { ok: false, error: 'A continue request is already open. Finish that checkout.' };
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
  try {
    await assertMonthlyPrice(stripe, plan, monthlyPriceId);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Monthly price check failed.' };
  }

  const now = input.now ?? new Date();
  const offerEnds = loaded.offer.offer_ends_at ? new Date(loaded.offer.offer_ends_at) : null;
  const early =
    offerEnds && !Number.isNaN(offerEnds.getTime()) && offerEnds.getTime() > now.getTime() + 60_000;
  const existingCustomerId = input.stripeCustomerId?.trim() || null;
  const metadata = {
    ...foundingCheckoutMetadata({
      tenantId: input.tenantId,
      tenantSlug: input.tenantSlug,
      plan,
      choice: 'continue_yes',
    }),
    founding_yes_by: input.actorUserId,
    founding_yes_price_cents: String(input.priceCents),
    founding_yes_shown_price: input.shownPrice,
  };

  const cardOk = await customerHasWorkingCard(
    stripe,
    existingCustomerId,
    loaded.offer.stripe_payment_method_id,
  );

  if (loaded.offer.choice === 'monthly_half' && loaded.offer.stripe_schedule_id && early) {
    if (!cardOk) {
      try {
        const session = await stripe.checkout.sessions.create(
          {
            mode: 'setup',
            ...(existingCustomerId
              ? { customer: existingCustomerId }
              : { customer_email: input.customerEmail, customer_creation: 'always' }),
            payment_method_types: ['card'],
            metadata,
            success_url: `${input.successUrl}${input.successUrl.includes('?') ? '&' : '?'}checkout=success`,
            cancel_url: input.cancelUrl,
          },
          { idempotencyKey: `founding-yes-setup-${input.tenantId}` },
        );
        if (!session.url) return { ok: false, error: 'Could not collect a working card.' };
        await admin
          .from('founding_offers')
          .update({
            yes_checkout_session_id: session.id,
            updated_at: now.toISOString(),
          })
          .eq('tenant_id', input.tenantId);
        return { ok: true, url: session.url };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Could not collect a working card.',
        };
      }
    }
    try {
      await releaseFoundingScheduleForYes(stripe, loaded.offer.stripe_schedule_id);
      await admin
        .from('founding_offers')
        .update({
          continue_yes_at: now.toISOString(),
          continue_yes_by: input.actorUserId,
          continue_yes_price_cents: input.priceCents,
          continue_yes_shown_price: input.shownPrice,
          status: 'continued',
          stripe_schedule_id: null,
          yes_claim_token: null,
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
      { idempotencyKey: `founding-yes-${input.tenantId}` },
    );
    if (!session.url) return { ok: false, error: 'Could not start checkout.' };
    await admin
      .from('founding_offers')
      .update({
        yes_checkout_session_id: session.id,
        updated_at: now.toISOString(),
      })
      .eq('tenant_id', input.tenantId);
    return { ok: true, url: session.url };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not start checkout.',
    };
  }
}

export async function expireFoundingCheckoutSessions(
  admin: Admin,
  tenantId: string,
): Promise<void> {
  const stripe = getStripe();
  const loaded = await loadFoundingOffer(admin, tenantId);
  if (!stripe || !loaded.offer) return;
  for (const sessionId of [
    loaded.offer.checkout_session_id,
    loaded.offer.prepaid_checkout_session_id,
    loaded.offer.yes_checkout_session_id,
  ]) {
    if (!sessionId) continue;
    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.status === 'open') await stripe.checkout.sessions.expire(sessionId);
    } catch {
      // Best effort before unmark.
    }
  }
  await admin
    .from('founding_offers')
    .update({
      checkout_session_id: null,
      prepaid_checkout_session_id: null,
      checkout_session_expires_at: null,
      checkout_claim_token: null,
      checkout_claimed_at: null,
      status: loaded.offer.status === 'checkout_pending' ? 'marked' : loaded.offer.status,
      updated_at: new Date().toISOString(),
    })
    .eq('tenant_id', tenantId);
}
