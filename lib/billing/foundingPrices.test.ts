import { describe, expect, it } from 'vitest';
import {
  foundingMonthlyPriceMatches,
  foundingPrepaidPriceMatches,
} from '@/lib/billing/foundingPrices';

describe('founding price checks', () => {
  it('accepts only the expected prepaid and monthly USD amounts', () => {
    expect(
      foundingPrepaidPriceMatches(
        { id: 'price_p', unit_amount: 32250, currency: 'usd', type: 'one_time', recurring: null },
        'business',
      ),
    ).toBe(true);
    expect(
      foundingPrepaidPriceMatches(
        { id: 'price_p', unit_amount: 38700, currency: 'usd', type: 'one_time', recurring: null },
        'business',
      ),
    ).toBe(false);
    expect(
      foundingMonthlyPriceMatches(
        {
          id: 'price_m',
          unit_amount: 12900,
          currency: 'usd',
          type: 'recurring',
          recurring: { interval: 'month' },
        },
        'business',
      ),
    ).toBe(true);
    expect(
      foundingMonthlyPriceMatches(
        {
          id: 'price_y',
          unit_amount: 12900,
          currency: 'usd',
          type: 'recurring',
          recurring: { interval: 'year' },
        },
        'business',
      ),
    ).toBe(false);
  });
});
