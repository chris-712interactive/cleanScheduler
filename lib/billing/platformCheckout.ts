import { getStripe } from '@/lib/stripe/server';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import {
  ensurePlatformPriceTaxCode,
  isPlatformAutomaticTaxEnabled,
  platformCheckoutTaxParams,
} from '@/lib/billing/platformAutomaticTax';
import {
  resolvePlatformPriceId,
  type PlatformBillingInterval,
  type PlatformPlanTier,
} from '@/lib/billing/platformPlans';

export type { PlatformBillingInterval, PlatformCheckoutKind } from '@/lib/billing/platformPlans';

export interface PlatformCheckoutParams {
  tenantId: string;
  tenantSlug: string;
  customerEmail: string;
  platformPlan: PlatformPlanTier;
  billingInterval?: PlatformBillingInterval;
  /** Full URL to tenant portal after successful Checkout */
  successUrl: string;
  /** Full URL if user cancels Checkout */
  cancelUrl: string;
  /** Reuse an existing Stripe customer when resubscribing after trial. */
  stripeCustomerId?: string | null;
  /** Launch-program promotion code id, redeemed on Starter checkout. */
  promotionCodeId?: string | null;
}

/**
 * Stripe Checkout for cleanScheduler platform subscription (tenant pays you).
 * Returns checkout URL, or null when Stripe / price id is not configured for this tier.
 */
export async function createPlatformSubscriptionCheckoutUrl(
  params: PlatformCheckoutParams,
): Promise<string | null> {
  if (isOutboundSuppressed()) return null;
  const stripe = getStripe();
  const billingInterval = params.billingInterval ?? 'month';
  const priceId = resolvePlatformPriceId(params.platformPlan, { interval: billingInterval });
  if (!stripe || !priceId) return null;
  const existingCustomerId = params.stripeCustomerId?.trim() || null;

  if (isPlatformAutomaticTaxEnabled()) {
    try {
      await ensurePlatformPriceTaxCode(stripe, priceId);
    } catch {
      // The Dashboard tax code still applies. A product write must not block checkout.
    }
  }

  const subscriptionMetadata = {
    tenant_id: params.tenantId,
    tenant_slug: params.tenantSlug,
    platform_plan: params.platformPlan,
    billing_interval: billingInterval,
  };

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    ...(existingCustomerId
      ? { customer: existingCustomerId }
      : { customer_email: params.customerEmail }),
    payment_method_collection: 'always',
    line_items: [{ price: priceId, quantity: 1 }],
    subscription_data: {
      metadata: subscriptionMetadata,
    },
    metadata: {
      ...subscriptionMetadata,
      checkout_kind: 'subscribe',
    },
    success_url: `${params.successUrl}${params.successUrl.includes('?') ? '&' : '?'}checkout=success`,
    cancel_url: params.cancelUrl,
    ...(params.platformPlan === 'starter' && params.promotionCodeId
      ? { discounts: [{ promotion_code: params.promotionCodeId }] }
      : {}),
    ...platformCheckoutTaxParams(existingCustomerId),
  });

  return session.url;
}
