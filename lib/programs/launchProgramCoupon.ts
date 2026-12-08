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
    update: (
      id: string,
      params: { discounts: Array<{ coupon: string }> },
    ) => Promise<{ id: string }>;
  };
  promotionCodes: {
    create: (params: {
      promotion: { type: 'coupon'; coupon: string };
      code: string;
      max_redemptions: number;
      metadata: Record<string, string>;
    }) => Promise<{ id: string; code: string }>;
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

export function couponMatchesLaunchAward(
  coupon: LaunchCouponRecord,
  starterProduct: string | null,
): boolean {
  if (coupon.valid === false) return false;
  if (coupon.percent_off !== 100) return false;
  if (coupon.duration !== 'repeating') return false;
  if (coupon.duration_in_months !== NEW_BUSINESS_LAUNCH_AWARD_MONTHS) return false;
  const products = coupon.applies_to?.products;
  if (products && products.length > 0) {
    if (!starterProduct) return false;
    return products.includes(starterProduct);
  }
  return true;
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
          'That coupon id already exists and is not a 100% off Starter coupon for 6 months. Use a different LAUNCH_PROGRAM_STRIPE_COUPON_ID.',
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
