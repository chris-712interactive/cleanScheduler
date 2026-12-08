import {
  NEW_BUSINESS_LAUNCH_AWARD_MONTHS,
  NEW_BUSINESS_LAUNCH_COUPON_METADATA,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
} from '@/lib/programs/newBusinessLaunch';

export type LaunchCouponRecord = {
  id: string;
  percent_off: number | null;
  duration: string | null;
  duration_in_months: number | null;
  valid?: boolean;
  applies_to?: { products?: string[] } | null;
};

export type LaunchPriceRecord = {
  id: string;
  product: string | { id: string } | null;
};

/**
 * Narrow Stripe surface. Tests pass a mock. The admin action adapts `getStripe()`.
 * No method here is called from a unit test against the live Stripe API.
 */
export type LaunchStripe = {
  coupons: {
    retrieve: (id: string) => Promise<LaunchCouponRecord>;
    create: (params: {
      id: string;
      percent_off: number;
      duration: 'repeating';
      duration_in_months: number;
      name: string;
      applies_to: { products: string[] };
      metadata: Record<string, string>;
    }) => Promise<LaunchCouponRecord>;
  };
  prices: {
    retrieve: (id: string) => Promise<LaunchPriceRecord>;
  };
  subscriptions: {
    retrieve: (id: string) => Promise<LaunchSubscriptionRecord>;
    update: (
      id: string,
      params: { discounts: Array<{ coupon: string }> },
      options?: { idempotencyKey?: string },
    ) => Promise<{ id: string }>;
  };
  promotionCodes: {
    create: (
      params: {
        promotion: { type: 'coupon'; coupon: string };
        code: string;
        max_redemptions: number;
        metadata: Record<string, string>;
      },
      options?: { idempotencyKey?: string },
    ) => Promise<{ id: string; code: string }>;
  };
};

export type LaunchSubscriptionRecord = {
  id: string;
  items?: {
    data?: Array<{
      price?: { id?: string | null; product?: string | { id: string } | null } | null;
    }>;
  };
};

export function isMissingStripeCoupon(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; statusCode?: unknown };
  return record.code === 'resource_missing' || record.statusCode === 404;
}

export function starterProductId(price: LaunchPriceRecord): string | null {
  if (!price.product) return null;
  if (typeof price.product === 'string') return price.product;
  return price.product.id || null;
}

/** True only when applies_to is exactly the Starter product and nothing else. */
export function couponIsStarterProductOnly(
  coupon: LaunchCouponRecord,
  starterProduct: string,
): boolean {
  const products = coupon.applies_to?.products ?? [];
  return products.length === 1 && products[0] === starterProduct;
}

export function couponMatchesLaunchAward(
  coupon: LaunchCouponRecord,
  starterProduct: string | null,
): boolean {
  if (coupon.valid === false) return false;
  if (coupon.percent_off !== 100) return false;
  if (coupon.duration !== 'repeating') return false;
  if (coupon.duration_in_months !== NEW_BUSINESS_LAUNCH_AWARD_MONTHS) return false;
  if (!starterProduct) return false;
  return couponIsStarterProductOnly(coupon, starterProduct);
}

export function subscriptionPriceAndProduct(subscription: LaunchSubscriptionRecord): {
  priceId: string | null;
  productId: string | null;
} {
  const price = subscription.items?.data?.[0]?.price;
  const product = price?.product;
  const productId = typeof product === 'string' ? product : (product?.id ?? null);
  return { priceId: price?.id ?? null, productId };
}

export function subscriptionQualifiesForLaunchAward(input: {
  platformPlan: string | null;
  priceId: string | null;
  productId: string | null;
  starterPriceId: string | null;
  starterProductId: string | null;
}): boolean {
  if (input.platformPlan && input.platformPlan !== 'starter') return false;
  if (input.starterPriceId && input.priceId && input.priceId !== input.starterPriceId) return false;
  if (input.starterProductId && input.productId && input.productId !== input.starterProductId) {
    return false;
  }
  if (input.platformPlan === 'starter') return true;
  if (input.starterPriceId && input.priceId === input.starterPriceId) return true;
  if (input.starterProductId && input.productId === input.starterProductId) return true;
  return false;
}

export const LAUNCH_AWARD_NOT_STARTER_MESSAGE =
  'This workspace subscription is not on Starter. The launch award only covers the Starter price.';

export const LAUNCH_AWARD_STRIPE_FAILED_MESSAGE =
  'Stripe could not apply the award. The claim was released. Try again.';

export const LAUNCH_AWARD_IN_PROGRESS_MESSAGE =
  'An award for this application is already being applied.';

export function launchAwardIdempotencyKey(applicationId: string): string {
  return `launch-award-${applicationId}`.slice(0, 255);
}

export async function ensureLaunchStarterCoupon(
  stripe: LaunchStripe,
  input: { couponId: string; starterPriceId: string | null },
): Promise<{ ok: true; couponId: string } | { ok: false; error: string }> {
  const couponId = input.couponId.trim();
  if (!couponId) {
    return { ok: false, error: 'The launch-program coupon id is empty.' };
  }

  let starterProduct: string | null = null;
  if (input.starterPriceId) {
    try {
      const price = await stripe.prices.retrieve(input.starterPriceId);
      starterProduct = starterProductId(price);
    } catch {
      return { ok: false, error: 'The Starter price could not be read from Stripe.' };
    }
  }

  try {
    const existing = await stripe.coupons.retrieve(couponId);
    if (!couponMatchesLaunchAward(existing, starterProduct)) {
      return {
        ok: false,
        error:
          'That coupon is not a 100% off coupon for 6 months limited to only the Starter product. Use a different LAUNCH_PROGRAM_STRIPE_COUPON_ID.',
      };
    }
    return { ok: true, couponId: existing.id };
  } catch (error) {
    if (!isMissingStripeCoupon(error)) {
      return { ok: false, error: 'Stripe could not look up the launch-program coupon.' };
    }
  }

  if (!input.starterPriceId || !starterProduct) {
    return {
      ok: false,
      error:
        'Set a Starter price (STRIPE_PLATFORM_PRICE_STARTER_MONTHLY or the legacy Starter price) so the coupon can be limited to that product, or set LAUNCH_PROGRAM_STRIPE_COUPON_ID to a coupon that already exists.',
    };
  }

  const created = await stripe.coupons.create({
    id: couponId,
    percent_off: 100,
    duration: 'repeating',
    duration_in_months: NEW_BUSINESS_LAUNCH_AWARD_MONTHS,
    name: NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
    applies_to: { products: [starterProduct] },
    metadata: { ...NEW_BUSINESS_LAUNCH_COUPON_METADATA },
  });
  return { ok: true, couponId: created.id };
}

export const LOCAL_LAUNCH_STARTER_PRICE_ID = 'price_local_starter';
const LOCAL_LAUNCH_STARTER_PRODUCT_ID = 'prod_local_starter';

/**
 * In-memory Stripe stand-in for the local app env when no Stripe secret is set.
 * It does not open a socket. Production and suppressed environments do not use it.
 */
export function localLaunchStripeDouble(couponId: string): LaunchStripe {
  const coupon: LaunchCouponRecord = {
    id: couponId,
    percent_off: 100,
    duration: 'repeating',
    duration_in_months: NEW_BUSINESS_LAUNCH_AWARD_MONTHS,
    applies_to: { products: [LOCAL_LAUNCH_STARTER_PRODUCT_ID] },
  };
  return {
    coupons: {
      retrieve: async (id) => {
        if (id !== coupon.id) {
          throw Object.assign(new Error('missing'), { code: 'resource_missing' });
        }
        return coupon;
      },
      create: async (params) => {
        coupon.id = params.id;
        return coupon;
      },
    },
    prices: {
      retrieve: async (id) => ({ id, product: LOCAL_LAUNCH_STARTER_PRODUCT_ID }),
    },
    subscriptions: {
      retrieve: async (id) => ({
        id,
        items: {
          data: [
            {
              price: {
                id: LOCAL_LAUNCH_STARTER_PRICE_ID,
                product: LOCAL_LAUNCH_STARTER_PRODUCT_ID,
              },
            },
          ],
        },
      }),
      update: async (id) => ({ id }),
    },
    promotionCodes: {
      create: async (params) => ({ id: `promo_local_${params.code}`, code: params.code }),
    },
  };
}
