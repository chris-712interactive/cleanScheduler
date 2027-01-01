import { foundingCouponId, type FoundingPlan } from '@/lib/billing/foundingOffer';

export type FoundingCouponRecord = {
  id: string;
  percent_off: number | null;
  duration: string | null;
  duration_in_months: number | null;
  valid?: boolean;
  applies_to?: { products?: string[] } | null;
};

export type FoundingPriceRecord = {
  id: string;
  product: string | { id: string } | null;
  unit_amount?: number | null;
};

export type FoundingStripe = {
  coupons: {
    retrieve: (id: string, params?: { expand?: string[] }) => Promise<FoundingCouponRecord>;
    create: (params: {
      id: string;
      percent_off: number;
      duration: 'repeating';
      duration_in_months: number;
      name: string;
      applies_to: { products: string[] };
      metadata: Record<string, string>;
    }) => Promise<FoundingCouponRecord>;
  };
  prices: {
    retrieve: (id: string) => Promise<FoundingPriceRecord>;
  };
};

function isMissingStripeCoupon(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; statusCode?: unknown };
  return record.code === 'resource_missing' || record.statusCode === 404;
}

function productId(price: FoundingPriceRecord): string | null {
  if (!price.product) return null;
  if (typeof price.product === 'string') return price.product;
  return price.product.id || null;
}

export function couponMatchesFoundingHalf(
  coupon: FoundingCouponRecord,
  product: string | null,
): boolean {
  if (coupon.valid === false) return false;
  if (coupon.percent_off !== 50) return false;
  if (coupon.duration !== 'repeating') return false;
  if (coupon.duration_in_months !== 6) return false;
  if (!product) return false;
  const products = coupon.applies_to?.products ?? [];
  return products.length === 1 && products[0] === product;
}

export async function ensureFoundingHalfCoupon(
  stripe: FoundingStripe,
  input: { plan: FoundingPlan; monthlyPriceId: string | null },
): Promise<{ ok: true; couponId: string } | { ok: false; error: string }> {
  const couponId = foundingCouponId(input.plan);
  let product: string | null = null;
  if (input.monthlyPriceId) {
    try {
      const price = await stripe.prices.retrieve(input.monthlyPriceId);
      product = productId(price);
    } catch {
      return { ok: false, error: 'The monthly plan price could not be read from Stripe.' };
    }
  }

  try {
    const existing = await stripe.coupons.retrieve(couponId, { expand: ['applies_to'] });
    if (!couponMatchesFoundingHalf(existing, product)) {
      return {
        ok: false,
        error:
          'The founding coupon is not 50% off for 6 months on only that plan product. Fix the coupon in Stripe before checkout.',
      };
    }
    return { ok: true, couponId: existing.id };
  } catch (error) {
    if (!isMissingStripeCoupon(error)) {
      return { ok: false, error: 'Stripe could not look up the founding coupon.' };
    }
  }

  if (!input.monthlyPriceId || !product) {
    return {
      ok: false,
      error:
        'Set the monthly Starter and Business prices so the founding coupon can be limited to that product.',
    };
  }

  const created = await stripe.coupons.create({
    id: couponId,
    percent_off: 50,
    duration: 'repeating',
    duration_in_months: 6,
    name: `Founding ${input.plan} half price 6 months`,
    applies_to: { products: [product] },
    metadata: { program: 'founding_offer', tier: input.plan, months: '6' },
  });
  return { ok: true, couponId: created.id };
}
