import { describe, expect, it } from 'vitest';
import {
  addUtcMonthsClamped,
  foundingDaysToReachThirtyFromSignup,
  foundingHidesStandardPicker,
  foundingMonthlyInvoiceDates,
  foundingChoicePaidMonthsEnd,
  foundingOfferEndsAt,
  foundingPaidAccessActive,
  foundingPaidAccessStartsAt,
  foundingSeventhInvoiceWouldFallOn,
  foundingShouldLock,
  foundingUsesNinetyDayRetention,
  FOUNDING_HALF_PRICE_CENTS,
  FOUNDING_PREPAID_CENTS,
  FOUNDING_REGULAR_CENTS,
} from '@/lib/billing/foundingOffer';
import { overlayFoundingSubscriptionAccess } from '@/lib/billing/foundingAccess';
import { resolveTenantSubscriptionAccess } from '@/lib/billing/tenantSubscriptionAccess';
import { canAccessStripeConnect } from '@/lib/billing/tenantSubscriptionAccess';
import { couponMatchesFoundingHalf, ensureFoundingHalfCoupon } from '@/lib/billing/foundingCoupon';
import {
  canceledAutoPurgeAt,
  getTenantPurgeStatus,
  isEligibleForCanceledWorkspaceAutoPurge,
} from '@/lib/billing/tenantPurge';
import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import type { FoundingOfferRow } from '@/lib/billing/foundingOffer';

function offer(partial: Partial<FoundingOfferRow>): FoundingOfferRow {
  return {
    tenant_id: 't1',
    marked_by: 'admin',
    marked_at: '2026-01-01T00:00:00.000Z',
    plan: 'business',
    choice: 'prepaid',
    choice_at: '2026-01-20T00:00:00.000Z',
    free_ends_at: '2026-01-31T00:00:00.000Z',
    offer_ends_at: '2026-07-31T00:00:00.000Z',
    paid_started_at: '2026-01-20T00:00:00.000Z',
    first_paid_at: '2026-01-20T00:00:00.000Z',
    first_payment_pending_at: null,
    prepaid_checkout_session_id: 'cs_test',
    prepaid_payment_intent_id: 'pi_test',
    checkout_session_id: 'cs_test',
    checkout_session_expires_at: null,
    yes_checkout_session_id: null,
    yes_checkout_session_expires_at: null,
    stripe_subscription_id: null,
    continue_subscription_id: null,
    stripe_schedule_id: null,
    stripe_payment_method_id: null,
    extra_charge_alert_at: null,
    extra_charge_alert_detail: null,
    checkout_claim_token: null,
    checkout_claimed_at: null,
    yes_claim_token: null,
    yes_claimed_at: null,
    continue_yes_at: null,
    continue_yes_by: null,
    continue_yes_price_cents: null,
    continue_yes_shown_price: null,
    reminder_21_sent_at: null,
    reminder_3_sent_at: null,
    reminder_21_error: null,
    reminder_3_error: null,
    lock_email_sent_at: null,
    lock_email_error: null,
    deletion_warning_sent_at: null,
    deletion_warning_error: null,
    status: 'paid',
    refunded_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-20T00:00:00.000Z',
    ...partial,
  };
}

describe('founding offer amounts and calendar', () => {
  it('keeps the approved half-price, prepaid, and regular amounts', () => {
    expect(FOUNDING_HALF_PRICE_CENTS).toEqual({ starter: 1950, business: 6450 });
    expect(FOUNDING_PREPAID_CENTS).toEqual({ starter: 9750, business: 32250 });
    expect(FOUNDING_REGULAR_CENTS).toEqual({ starter: 3900, business: 12900 });
    expect(PLATFORM_TIER_ENTITLEMENTS.starter.monthlyPriceUsd).toBe(39);
    expect(PLATFORM_TIER_ENTITLEMENTS.business.monthlyPriceUsd).toBe(129);
  });

  it('starts paid time when the free days end if the customer chooses early', () => {
    const now = new Date('2026-01-10T00:00:00.000Z');
    const start = foundingPaidAccessStartsAt({
      now,
      freeEndsAt: '2026-01-31T00:00:00.000Z',
    });
    expect(start.toISOString()).toBe('2026-01-31T00:00:00.000Z');
    expect(foundingOfferEndsAt(start).toISOString()).toBe('2026-07-31T00:00:00.000Z');
  });

  it('shows the six paid months ending from the free-day end, or from today if they are over', () => {
    expect(
      foundingChoicePaidMonthsEnd({
        now: new Date('2026-01-10T00:00:00.000Z'),
        freeEndsAt: '2026-01-31T00:00:00.000Z',
      }).toISOString(),
    ).toBe('2026-07-31T00:00:00.000Z');
    expect(
      foundingChoicePaidMonthsEnd({
        now: new Date('2026-02-15T00:00:00.000Z'),
        freeEndsAt: '2026-01-31T00:00:00.000Z',
      }).toISOString(),
    ).toBe('2026-08-15T00:00:00.000Z');
  });

  it('creates exactly six monthly invoice dates from the 31st and no seventh', () => {
    const start = new Date('2026-01-31T15:00:00.000Z');
    const invoices = foundingMonthlyInvoiceDates(start);
    expect(invoices).toHaveLength(6);
    expect(invoices.map((d) => d.toISOString().slice(0, 10))).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
      '2026-06-30',
    ]);
    expect(foundingSeventhInvoiceWouldFallOn(start).toISOString().slice(0, 10)).toBe('2026-07-31');
    expect(addUtcMonthsClamped(start, 6).toISOString().slice(0, 10)).toBe('2026-07-31');
  });

  it('computes trial extension days to reach 30 days from signup', () => {
    const days = foundingDaysToReachThirtyFromSignup({
      signupAt: '2026-01-01T00:00:00.000Z',
      trialEndsAt: '2026-01-08T00:00:00.000Z',
      now: new Date('2026-01-03T00:00:00.000Z'),
    });
    expect(days).toBe(23);
  });
});

describe('founding access, lock, and retention', () => {
  it('keeps trial access during remaining free days after an early prepaid choice', () => {
    const row = offer({});
    const now = new Date('2026-01-25T00:00:00.000Z');
    expect(foundingPaidAccessActive(row, now)).toBe(false);
    const access = overlayFoundingSubscriptionAccess(
      resolveTenantSubscriptionAccess({
        billingStatus: 'trialing',
        trialEndsAt: row.free_ends_at,
        tenantIsActive: true,
        stripeSubscriptionId: null,
        now,
      }),
      row,
      now,
    );
    expect(access).toBe('trialing');
    expect(canAccessStripeConnect('trialing')).toBe(false);
  });

  it('locks at the offer end when there is no yes', () => {
    const row = offer({});
    const now = new Date('2026-07-31T00:00:00.000Z');
    expect(foundingShouldLock(row, now)).toBe(true);
    expect(
      overlayFoundingSubscriptionAccess(
        resolveTenantSubscriptionAccess({
          billingStatus: 'active',
          trialEndsAt: null,
          tenantIsActive: true,
          stripeSubscriptionId: null,
          now,
        }),
        row,
        now,
      ),
    ).toBe('suspended');
  });

  it('uses 90-day retention only after a paid founding choice', () => {
    expect(
      foundingUsesNinetyDayRetention(
        offer({ paid_started_at: null, first_paid_at: null, status: 'marked' }),
      ),
    ).toBe(false);
    expect(foundingUsesNinetyDayRetention(offer({}))).toBe(true);
    const canceledAt = '2026-07-31T00:00:00.000Z';
    expect(canceledAutoPurgeAt(canceledAt, 90)?.toISOString()).toBe('2026-10-29T00:00:00.000Z');
    expect(canceledAutoPurgeAt(canceledAt, 30)?.toISOString()).toBe('2026-08-30T00:00:00.000Z');
    const now = new Date('2026-09-15T00:00:00.000Z');
    expect(
      isEligibleForCanceledWorkspaceAutoPurge(
        {
          activated_at: '2026-01-31T00:00:00.000Z',
          trial_ends_at: '2026-01-31T00:00:00.000Z',
          status: 'canceled',
          canceled_at: canceledAt,
        },
        now,
        30,
      ),
    ).toBe(true);
    expect(
      isEligibleForCanceledWorkspaceAutoPurge(
        {
          activated_at: '2026-01-31T00:00:00.000Z',
          trial_ends_at: '2026-01-31T00:00:00.000Z',
          status: 'canceled',
          canceled_at: canceledAt,
        },
        now,
        90,
      ),
    ).toBe(false);
    const status = getTenantPurgeStatus(
      {
        activated_at: '2026-01-31T00:00:00.000Z',
        trial_ends_at: '2026-01-31T00:00:00.000Z',
        status: 'canceled',
        canceled_at: canceledAt,
      },
      now,
      { canceledGraceDays: 90 },
    );
    expect(status.autoPurgeAt?.toISOString()).toBe('2026-10-29T00:00:00.000Z');
  });

  it('hides the standard picker for a marked founding workspace until they continue', () => {
    expect(foundingHidesStandardPicker(offer({ status: 'marked', paid_started_at: null }))).toBe(
      true,
    );
    expect(
      foundingHidesStandardPicker(offer({ status: 'continued', continue_yes_at: '2026-07-01' })),
    ).toBe(false);
    expect(foundingHidesStandardPicker(null)).toBe(false);
  });
});

describe('founding coupon and unchanged billing defaults', () => {
  it('accepts only a 50% repeating 6-month coupon limited to one product', () => {
    expect(
      couponMatchesFoundingHalf(
        {
          id: 'cs_founding_business_half_6mo',
          percent_off: 50,
          duration: 'repeating',
          duration_in_months: 6,
          applies_to: { products: ['prod_business'] },
        },
        'prod_business',
      ),
    ).toBe(true);
    expect(
      couponMatchesFoundingHalf(
        {
          id: 'bad',
          percent_off: 50,
          duration: 'repeating',
          duration_in_months: 6,
          applies_to: { products: ['prod_business', 'prod_starter'] },
        },
        'prod_business',
      ),
    ).toBe(false);
  });

  it('accepts an existing coupon when applies_to is expanded', async () => {
    const stripe = {
      prices: {
        retrieve: async () => ({ id: 'price_business_monthly', product: 'prod_business' }),
      },
      coupons: {
        retrieve: async (_id: string, params?: { expand?: string[] }) => ({
          id: 'cs_founding_business_half_6mo',
          percent_off: 50,
          duration: 'repeating',
          duration_in_months: 6,
          applies_to: params?.expand?.includes('applies_to')
            ? { products: ['prod_business'] }
            : undefined,
        }),
        create: async () => {
          throw new Error('should not create an existing coupon');
        },
      },
    };
    await expect(
      ensureFoundingHalfCoupon(stripe, {
        plan: 'business',
        monthlyPriceId: 'price_business_monthly',
      }),
    ).resolves.toEqual({ ok: true, couponId: 'cs_founding_business_half_6mo' });
  });

  it('leaves a normal trial, yearly-capable access resolver, and Connect trial block unchanged', () => {
    const now = new Date('2026-01-05T00:00:00.000Z');
    expect(
      resolveTenantSubscriptionAccess({
        billingStatus: 'trialing',
        trialEndsAt: '2026-01-08T00:00:00.000Z',
        tenantIsActive: true,
        stripeSubscriptionId: null,
        now,
      }),
    ).toBe('trialing');
    expect(canAccessStripeConnect('trialing')).toBe(false);
    expect(canAccessStripeConnect('active')).toBe(true);
    expect(
      overlayFoundingSubscriptionAccess(
        resolveTenantSubscriptionAccess({
          billingStatus: 'active',
          trialEndsAt: null,
          tenantIsActive: true,
          stripeSubscriptionId: 'sub_existing',
          now,
        }),
        null,
        now,
      ),
    ).toBe('active');
  });
});
