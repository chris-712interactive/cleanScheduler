import {
  FOUNDING_PREPAID_CENTS,
  FOUNDING_REGULAR_CENTS,
  type FoundingPlan,
} from '@/lib/billing/foundingOffer';

export type FoundingPriceCheck = {
  id: string;
  unit_amount?: number | null;
  currency?: string | null;
  type?: string | null;
  recurring?: { interval?: string | null } | null;
};

export function foundingPrepaidPriceMatches(
  price: FoundingPriceCheck,
  plan: FoundingPlan,
): boolean {
  return (
    price.unit_amount === FOUNDING_PREPAID_CENTS[plan] &&
    (price.currency ?? '').toLowerCase() === 'usd' &&
    price.type === 'one_time' &&
    !price.recurring
  );
}

export function foundingMonthlyPriceMatches(
  price: FoundingPriceCheck,
  plan: FoundingPlan,
): boolean {
  return (
    price.unit_amount === FOUNDING_REGULAR_CENTS[plan] &&
    (price.currency ?? '').toLowerCase() === 'usd' &&
    (price.type === 'recurring' || Boolean(price.recurring)) &&
    (price.recurring?.interval ?? 'month') === 'month'
  );
}
