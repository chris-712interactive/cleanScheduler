import { describe, expect, it } from 'vitest';
import {
  foundingOfferExcludedFromMrr,
  isTrialPastEndDate,
  monthlyRecurringCentsForAccount,
} from '@/lib/admin/platformStats';

describe('monthlyRecurringCentsForAccount', () => {
  it('prices an active Stripe subscription from the plan and interval', () => {
    expect(
      monthlyRecurringCentsForAccount({
        status: 'active',
        platform_plan: 'starter',
        billing_interval: 'month',
        admin_granted_at: null,
        stripe_subscription_id: 'sub_live',
      }),
    ).toBe(3900);
    expect(
      monthlyRecurringCentsForAccount({
        status: 'active',
        platform_plan: 'pro',
        billing_interval: 'year',
        admin_granted_at: null,
        stripe_subscription_id: 'sub_year',
      }),
    ).toBe(23900);
  });

  it('leaves an admin-granted plan out of estimated MRR', () => {
    expect(
      monthlyRecurringCentsForAccount({
        status: 'active',
        platform_plan: 'business',
        billing_interval: 'month',
        admin_granted_at: '2026-10-27T00:00:00.000Z',
        stripe_subscription_id: null,
      }),
    ).toBe(0);
  });

  it('leaves a trialing workspace out of estimated MRR', () => {
    expect(
      monthlyRecurringCentsForAccount({
        status: 'trialing',
        platform_plan: null,
        billing_interval: null,
        admin_granted_at: null,
        stripe_subscription_id: null,
      }),
    ).toBe(0);
  });

  it('leaves an active row without a Stripe subscription out of estimated MRR', () => {
    expect(
      monthlyRecurringCentsForAccount({
        status: 'active',
        platform_plan: 'starter',
        billing_interval: 'month',
        admin_granted_at: null,
        stripe_subscription_id: null,
      }),
    ).toBe(0);
  });

  it('leaves a founding offer out of estimated MRR until the offer window ends', () => {
    expect(
      monthlyRecurringCentsForAccount({
        status: 'active',
        platform_plan: 'starter',
        billing_interval: 'month',
        admin_granted_at: null,
        stripe_subscription_id: 'sub_founding',
        foundingOfferExcluded: true,
      }),
    ).toBe(0);
  });
});

describe('isTrialPastEndDate', () => {
  const now = Date.parse('2027-01-01T00:00:00.000Z');

  it('flags a trialing row whose end date has passed', () => {
    expect(
      isTrialPastEndDate({ status: 'trialing', trial_ends_at: '2026-06-15T00:00:00.000Z' }, now),
    ).toBe(true);
  });

  it('does not flag a trial that is still open or a paid row', () => {
    expect(
      isTrialPastEndDate({ status: 'trialing', trial_ends_at: '2027-02-01T00:00:00.000Z' }, now),
    ).toBe(false);
    expect(
      isTrialPastEndDate({ status: 'active', trial_ends_at: '2026-06-15T00:00:00.000Z' }, now),
    ).toBe(false);
  });
});

describe('foundingOfferExcludedFromMrr', () => {
  const now = Date.parse('2027-01-01T00:00:00.000Z');

  it('excludes unpaid founding offers and offers still inside the window', () => {
    expect(foundingOfferExcludedFromMrr(null, now)).toBe(false);
    expect(foundingOfferExcludedFromMrr({ first_paid_at: null, offer_ends_at: null }, now)).toBe(
      true,
    );
    expect(
      foundingOfferExcludedFromMrr(
        { first_paid_at: '2026-12-01T00:00:00.000Z', offer_ends_at: '2027-06-01T00:00:00.000Z' },
        now,
      ),
    ).toBe(true);
  });

  it('counts a founding workspace after the offer window and first payment', () => {
    expect(
      foundingOfferExcludedFromMrr(
        { first_paid_at: '2026-08-01T00:00:00.000Z', offer_ends_at: '2026-12-01T00:00:00.000Z' },
        now,
      ),
    ).toBe(false);
  });
});
