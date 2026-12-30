import { describe, expect, it, vi } from 'vitest';
import {
  createFoundingMonthlySchedule,
  foundingMonthlyScheduleCreateParams,
} from '@/lib/billing/foundingSchedule';

vi.mock('@/lib/billing/platformPlans', () => ({
  resolvePlatformPriceId: () => 'price_business_monthly',
}));

describe('founding monthly schedule parameters', () => {
  it('starts the paid phase after the free days and lasts exactly 6 months', () => {
    const params = foundingMonthlyScheduleCreateParams({
      customerId: 'cus_1',
      plan: 'business',
      priceId: 'price_business_monthly',
      paymentMethodId: 'pm_1',
      tenantId: 'tenant-1',
      tenantSlug: 'north',
      freeEndsAt: '2026-03-02T00:00:00.000Z',
      now: new Date('2026-01-31T00:00:00.000Z'),
    });
    expect(params.end_behavior).toBe('cancel');
    expect(params.start_date).toBe(Math.floor(Date.parse('2026-03-02T00:00:00.000Z') / 1000));
    expect(params.phases).toHaveLength(1);
    expect(params.phases?.[0]).toEqual(
      expect.objectContaining({
        duration: { interval: 'month', interval_count: 6 },
        discounts: [{ coupon: 'cs_founding_business_half_6mo' }],
      }),
    );
    expect(JSON.stringify(params)).not.toContain('iterations');
  });

  it('reuses an existing schedule and does not cancel the subscription', async () => {
    const stripe = {
      subscriptions: {
        retrieve: vi.fn(),
        cancel: vi.fn(),
        update: vi.fn(),
      },
      subscriptionSchedules: {
        create: vi.fn(),
        update: vi.fn(),
        retrieve: vi.fn().mockResolvedValue({ id: 'sub_sched_1', subscription: 'sub_1' }),
        release: vi.fn(),
      },
    };
    const result = await createFoundingMonthlySchedule(stripe, {
      customerId: 'cus_1',
      plan: 'business',
      paymentMethodId: 'pm_1',
      tenantId: 'tenant-1',
      tenantSlug: 'north',
      freeEndsAt: null,
      existingScheduleId: 'sub_sched_1',
    });
    expect(result).toEqual({ ok: true, scheduleId: 'sub_sched_1', subscriptionId: 'sub_1' });
    expect(stripe.subscriptionSchedules.create).not.toHaveBeenCalled();
    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
  });
});
