import { describe, expect, it, vi } from 'vitest';
import {
  createFoundingMonthlySchedule,
  foundingMonthlyScheduleCreateParams,
  releaseFoundingScheduleForYes,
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

  it('clears cancel_at after release and only then treats the yes as ready', async () => {
    const stripe = {
      subscriptions: {
        retrieve: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'sub_1',
            cancel_at: 1780000000,
            cancel_at_period_end: false,
          })
          .mockResolvedValue({ id: 'sub_1', cancel_at: null, cancel_at_period_end: false }),
        cancel: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      subscriptionSchedules: {
        create: vi.fn(),
        update: vi.fn(),
        retrieve: vi.fn().mockResolvedValue({
          id: 'sub_sched_1',
          status: 'active',
          subscription: 'sub_1',
          released_subscription: null,
        }),
        release: vi.fn().mockResolvedValue({
          id: 'sub_sched_1',
          status: 'released',
          subscription: null,
          released_subscription: 'sub_1',
        }),
      },
    };
    await releaseFoundingScheduleForYes(stripe, 'sub_sched_1');
    expect(stripe.subscriptionSchedules.release).toHaveBeenCalledWith('sub_sched_1', {
      preserve_cancel_date: false,
    });
    expect(stripe.subscriptions.update).toHaveBeenCalledTimes(1);
    expect(stripe.subscriptions.update).toHaveBeenCalledWith('sub_1', { cancel_at: '' });
  });

  it('records a retry as ready when Stripe already shows no cancellation', async () => {
    const stripe = {
      subscriptions: {
        retrieve: vi.fn().mockResolvedValue({
          id: 'sub_1',
          status: 'active',
          cancel_at: null,
          cancel_at_period_end: false,
        }),
        cancel: vi.fn(),
        update: vi.fn(),
      },
      subscriptionSchedules: {
        create: vi.fn(),
        update: vi.fn(),
        retrieve: vi.fn().mockResolvedValue({
          id: 'sub_sched_1',
          status: 'released',
          subscription: null,
          released_subscription: 'sub_1',
        }),
        release: vi.fn(),
      },
    };
    await releaseFoundingScheduleForYes(stripe, 'sub_sched_1');
    expect(stripe.subscriptionSchedules.release).not.toHaveBeenCalled();
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it('does not treat the yes as ready when the subscription is canceled', async () => {
    const stripe = {
      subscriptions: {
        retrieve: vi.fn().mockResolvedValue({
          id: 'sub_1',
          status: 'canceled',
          cancel_at: null,
          cancel_at_period_end: false,
        }),
        cancel: vi.fn(),
        update: vi.fn(),
      },
      subscriptionSchedules: {
        create: vi.fn(),
        update: vi.fn(),
        retrieve: vi.fn().mockResolvedValue({
          id: 'sub_sched_1',
          status: 'released',
          subscription: null,
          released_subscription: 'sub_1',
        }),
        release: vi.fn(),
      },
    };
    await expect(releaseFoundingScheduleForYes(stripe, 'sub_sched_1')).rejects.toThrow(
      /no longer active/,
    );
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it('does not treat the yes as ready when clearing cancel_at fails', async () => {
    const stripe = {
      subscriptions: {
        retrieve: vi.fn().mockResolvedValue({
          id: 'sub_1',
          cancel_at: 1780000000,
          cancel_at_period_end: false,
        }),
        cancel: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      subscriptionSchedules: {
        create: vi.fn(),
        update: vi.fn(),
        retrieve: vi.fn().mockResolvedValue({
          id: 'sub_sched_1',
          status: 'released',
          subscription: null,
          released_subscription: 'sub_1',
        }),
        release: vi.fn(),
      },
    };
    await expect(releaseFoundingScheduleForYes(stripe, 'sub_sched_1')).rejects.toThrow(
      /still set to cancel/,
    );
    expect(stripe.subscriptionSchedules.release).not.toHaveBeenCalled();
    expect(stripe.subscriptions.update).toHaveBeenCalled();
  });

  it('keeps a schedule that has not started and switches it to release', async () => {
    const stripe = {
      subscriptions: {
        retrieve: vi.fn(),
        cancel: vi.fn(),
        update: vi.fn(),
      },
      subscriptionSchedules: {
        create: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
        retrieve: vi.fn().mockResolvedValue({
          id: 'sub_sched_1',
          status: 'not_started',
          subscription: null,
          released_subscription: null,
          phases: [
            {
              start_date: 1772400000,
              items: [{ price: 'price_business_monthly', quantity: 1 }],
              discounts: [{ coupon: 'cs_founding_business_half_6mo' }],
              metadata: { founding_choice: 'monthly_half' },
            },
          ],
        }),
        release: vi.fn(),
      },
    };
    await releaseFoundingScheduleForYes(stripe, 'sub_sched_1');
    expect(stripe.subscriptionSchedules.release).not.toHaveBeenCalled();
    expect(stripe.subscriptionSchedules.update).toHaveBeenCalledWith(
      'sub_sched_1',
      expect.objectContaining({ end_behavior: 'release' }),
    );
  });
});
