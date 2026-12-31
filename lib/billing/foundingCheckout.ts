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

async function releaseYesClaim(admin: Admin, tenantId: string, token: string): Promise<void> {
  await admin.rpc('release_founding_yes', { p_tenant: tenantId, p_token: token });
}

function sessionMatchesRequest(
  session: Stripe.Checkout.Session,
  choice: string,
  plan: string,
): boolean {
  return session.metadata?.founding_choice === choice && session.metadata?.platform_plan === plan;
}

async function reuseOrExpireSession(
  stripe: Stripe,
  sessionId: string | null | undefined,
  choice: string,
  plan: string,
): Promise<{ url: string | null; blocked: string | null }> {
  if (!sessionId) return { url: null, blocked: null };
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.status === 'complete') {
    return { url: null, blocked: 'Checkout already finished. Wait for payment confirmation.' };
  }
  if (session.status === 'open' && sessionMatchesRequest(session, choice, plan) && session.url) {
    return { url: session.url, blocked: null };
  }
  if (session.status === 'open') {
    await stripe.checkout.sessions.expire(sessionId);
    const expired = await stripe.checkout.sessions.retrieve(sessionId);
    if (expired.status !== 'expired') {
      return { url: null, blocked: 'Could not expire the previous checkout session.' };
    }
  }
  return { url: null, blocked: null };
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

export async function confirmFoundingCard(
  stripe: Stripe,
  input: { customerId: string; paymentMethodId: string },
): Promise<'confirmed' | 'requires_action' | 'failed'> {
  try {
    const intent = await stripe.setupIntents.create({
      customer: input.customerId,
      payment_method: input.paymentMethodId,
      confirm: true,
      usage: 'off_session',
      automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
    });
    if (intent.status === 'succeeded') return 'confirmed';
    if (intent.status === 'requires_action' || intent.status === 'requires_confirmation') {
      return 'requires_action';
    }
    return 'failed';
  } catch {
    return 'failed';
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
  if (loaded.offer.first_paid_at || loaded.offer.stripe_schedule_id) {
    return { ok: false, error: 'This founding choice is already paid.' };
  }

  const stripe = getStripe();
  if (!stripe) return { ok: false, error: 'Stripe is not configured.' };

  try {
    const reused = await reuseOrExpireSession(
      stripe,
      loaded.offer.checkout_session_id ?? loaded.offer.prepaid_checkout_session_id,
      choice,
      plan,
    );
    if (reused.blocked) return { ok: false, error: reused.blocked };
    if (reused.url) return { ok: true, url: reused.url };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not read the open checkout session.',
    };
  }

  const token = randomUUID();
  const claimed = await claimCheckout(admin, {
    tenantId: input.tenantId,
    token,
    choice,
    plan,
  });
  if (!claimed.ok) {
    const again = await loadFoundingOffer(admin, input.tenantId);
    try {
      const reused = await reuseOrExpireSession(
        stripe,
        again.offer?.checkout_session_id ?? again.offer?.prepaid_checkout_session_id,
        choice,
        plan,
      );
      if (reused.url) return { ok: true, url: reused.url };
    } catch {
      return claimed;
    }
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
        { idempotencyKey: `founding-prepaid-${input.tenantId}-${token}` },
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
      { idempotencyKey: `founding-setup-${input.tenantId}-${token}` },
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

  try {
    const reused = await reuseOrExpireSession(
      stripe,
      loaded.offer.yes_checkout_session_id,
      'continue_yes',
      plan,
    );
    if (reused.blocked) return { ok: false, error: reused.blocked };
    if (reused.url) return { ok: true, url: reused.url };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not read the open continue checkout.',
    };
  }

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
    try {
      const reused = await reuseOrExpireSession(
        stripe,
        claimed?.checkout_session_id,
        'continue_yes',
        plan,
      );
      if (reused.url) return { ok: true, url: reused.url };
    } catch {
      // Fall through to the claim error.
    }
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
    await releaseYesClaim(admin, input.tenantId, token);
    return { ok: false, error: 'Stripe checkout is not configured for the selected plan.' };
  }
  try {
    await assertMonthlyPrice(stripe, plan, monthlyPriceId);
  } catch (err) {
    await releaseYesClaim(admin, input.tenantId, token);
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

  const openCardCheckout = async () => {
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
      { idempotencyKey: `founding-yes-setup-${input.tenantId}-${token}` },
    );
    if (!session.url) throw new Error('Could not collect a working card.');
    const { error: saveError } = await admin
      .from('founding_offers')
      .update({
        yes_checkout_session_id: session.id,
        yes_checkout_session_expires_at: session.expires_at
          ? new Date(session.expires_at * 1000).toISOString()
          : null,
        updated_at: now.toISOString(),
      })
      .eq('tenant_id', input.tenantId);
    if (saveError) {
      await stripe.checkout.sessions.expire(session.id);
      throw new Error(saveError.message);
    }
    return session.url;
  };

  if (loaded.offer.choice === 'monthly_half' && loaded.offer.stripe_schedule_id && early) {
    const paymentMethodId = loaded.offer.stripe_payment_method_id;
    const cardState =
      existingCustomerId && paymentMethodId
        ? await confirmFoundingCard(stripe, {
            customerId: existingCustomerId,
            paymentMethodId,
          })
        : 'failed';
    if (cardState !== 'confirmed') {
      try {
        return { ok: true, url: await openCardCheckout() };
      } catch (err) {
        await releaseYesClaim(admin, input.tenantId, token);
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
      await releaseYesClaim(admin, input.tenantId, token);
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
    if (!session.url) {
      await releaseYesClaim(admin, input.tenantId, token);
      return { ok: false, error: 'Could not start checkout.' };
    }
    const { error: saveError } = await admin
      .from('founding_offers')
      .update({
        yes_checkout_session_id: session.id,
        yes_checkout_session_expires_at: session.expires_at
          ? new Date(session.expires_at * 1000).toISOString()
          : null,
        updated_at: now.toISOString(),
      })
      .eq('tenant_id', input.tenantId);
    if (saveError) {
      await stripe.checkout.sessions.expire(session.id);
      await releaseYesClaim(admin, input.tenantId, token);
      return { ok: false, error: saveError.message };
    }
    return { ok: true, url: session.url };
  } catch (err) {
    await releaseYesClaim(admin, input.tenantId, token);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not start checkout.',
    };
  }
}

export async function expireFoundingCheckoutSessions(
  admin: Admin,
  tenantId: string,
  stripeClient: Stripe | null = getStripe(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const stripe = stripeClient;
  const loaded = await loadFoundingOffer(admin, tenantId);
  if (loaded.schemaMissing) {
    return { ok: false, error: 'The founding offer is not available on this database yet.' };
  }
  if (!loaded.offer) return { ok: true };
  if (loaded.offer.stripe_schedule_id) {
    return { ok: false, error: 'A founding schedule already exists. The mark stays.' };
  }
  const sessionIds = [
    loaded.offer.checkout_session_id,
    loaded.offer.prepaid_checkout_session_id,
    loaded.offer.yes_checkout_session_id,
  ].filter((id): id is string => Boolean(id));
  if (sessionIds.length > 0 && !stripe) {
    return {
      ok: false,
      error: 'Stripe is not configured, so the open checkout cannot be expired.',
    };
  }
  for (const sessionId of sessionIds) {
    try {
      const session = await stripe!.checkout.sessions.retrieve(sessionId);
      if (session.status === 'complete') {
        return {
          ok: false,
          error: 'Checkout already finished. Wait for payment confirmation before unmarking.',
        };
      }
      if (session.status === 'open') {
        await stripe!.checkout.sessions.expire(sessionId);
        const expired = await stripe!.checkout.sessions.retrieve(sessionId);
        if (expired.status !== 'expired') {
          return { ok: false, error: 'Stripe did not confirm that the checkout session expired.' };
        }
      } else if (session.status !== 'expired') {
        return { ok: false, error: 'The checkout session is not expired.' };
      }
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'Could not retrieve or expire the founding checkout session.',
      };
    }
  }
  await admin
    .from('founding_offers')
    .update({
      checkout_session_id: null,
      prepaid_checkout_session_id: null,
      checkout_session_expires_at: null,
      yes_checkout_session_id: null,
      yes_checkout_session_expires_at: null,
      checkout_claim_token: null,
      checkout_claimed_at: null,
      status: loaded.offer.status === 'checkout_pending' ? 'marked' : loaded.offer.status,
      updated_at: new Date().toISOString(),
    })
    .eq('tenant_id', tenantId);
  return { ok: true };
}
