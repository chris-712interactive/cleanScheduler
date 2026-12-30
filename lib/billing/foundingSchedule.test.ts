import { describe, expect, it, vi } from 'vitest';
import { attachFoundingMonthlyScheduleFailClosed } from '@/lib/billing/foundingSchedule';

vi.mock('@/lib/billing/platformPlans', () => ({
  resolvePlatformPriceId: () => 'price_business_monthly',
}));

describe('founding monthly schedule fail-closed', () => {
  it('sets a 6-iteration cancel schedule when the subscription is created', async () => {
    const stripe = {
      subscriptions: {
        retrieve: vi.fn(),
        cancel: vi.fn(),
        update: vi.fn(),
      },
      subscriptionSchedules: {
        create: vi.fn().mockResolvedValue({ id: 'sub_sched_1' }),
        update: vi.fn().mockResolvedValue({ id: 'sub_sched_1' }),
        retrieve: vi.fn(),
      },
    };
    const result = await attachFoundingMonthlyScheduleFailClosed(stripe, {
      subscriptionId: 'sub_1',
      plan: 'business',
    });
    expect(result).toEqual({ ok: true, scheduleId: 'sub_sched_1' });
    expect(stripe.subscriptionSchedules.update).toHaveBeenCalledWith(
      'sub_sched_1',
      expect.objectContaining({
        end_behavior: 'cancel',
        phases: [
          expect.objectContaining({
            iterations: 6,
            discounts: [{ coupon: 'cs_founding_business_half_6mo' }],
          }),
        ],
      }),
    );
    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
  });

  it('cancels the subscription if the end cannot be set', async () => {
    const stripe = {
      subscriptions: {
        retrieve: vi.fn(),
        cancel: vi.fn().mockResolvedValue({}),
        update: vi.fn(),
      },
      subscriptionSchedules: {
        create: vi.fn().mockRejectedValue(new Error('stripe down')),
        update: vi.fn(),
        retrieve: vi.fn(),
      },
    };
    const result = await attachFoundingMonthlyScheduleFailClosed(stripe, {
      subscriptionId: 'sub_1',
      plan: 'starter',
    });
    expect(result.ok).toBe(false);
    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub_1');
  });
});
