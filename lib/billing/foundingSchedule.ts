import type Stripe from 'stripe';
import { resolvePlatformPriceId } from '@/lib/billing/platformPlans';
import {
  foundingCouponId,
  parseFoundingPlan,
  type FoundingPlan,
} from '@/lib/billing/foundingOffer';

export type FoundingScheduleStripe = {
  subscriptions: {
    retrieve: (id: string) => Promise<Stripe.Subscription>;
    cancel: (id: string) => Promise<unknown>;
    update: (id: string, params: { cancel_at?: number | null }) => Promise<unknown>;
  };
  subscriptionSchedules: {
    create: (params: Stripe.SubscriptionScheduleCreateParams) => Promise<{ id: string }>;
    update: (
      id: string,
      params: Stripe.SubscriptionScheduleUpdateParams,
    ) => Promise<{ id: string }>;
    retrieve: (
      id: string,
    ) => Promise<{ id: string; subscription?: string | { id: string } | null }>;
  };
};

function subscriptionIdFromSchedule(schedule: {
  subscription?: string | { id: string } | null;
}): string | null {
  if (!schedule.subscription) return null;
  return typeof schedule.subscription === 'string'
    ? schedule.subscription
    : schedule.subscription.id;
}

/**
 * Puts a 6-period founding schedule on the subscription with end_behavior cancel.
 * If the schedule cannot be created, the subscription is canceled so a later
 * job cannot leave a full-price renewal in place.
 */
export async function attachFoundingMonthlyScheduleFailClosed(
  stripe: FoundingScheduleStripe,
  input: {
    subscriptionId: string;
    plan: FoundingPlan;
    existingScheduleId?: string | null;
    trialEndUnix?: number | null;
  },
): Promise<{ ok: true; scheduleId: string } | { ok: false; error: string; canceled: boolean }> {
  if (input.existingScheduleId) {
    try {
      const existing = await stripe.subscriptionSchedules.retrieve(input.existingScheduleId);
      if (subscriptionIdFromSchedule(existing) === input.subscriptionId) {
        return { ok: true, scheduleId: existing.id };
      }
    } catch {
      // Recreate below.
    }
  }

  const priceId = resolvePlatformPriceId(input.plan, { interval: 'month' });
  if (!priceId) {
    await cancelQuietly(stripe, input.subscriptionId);
    return { ok: false, error: 'Monthly price is not configured.', canceled: true };
  }

  try {
    const created = await stripe.subscriptionSchedules.create({
      from_subscription: input.subscriptionId,
    });
    const couponId = foundingCouponId(input.plan);
    const paidPhase = {
      items: [{ price: priceId, quantity: 1 }],
      discounts: [{ coupon: couponId }],
      iterations: 6,
    };
    const phases =
      input.trialEndUnix && input.trialEndUnix * 1000 > Date.now() + 60_000
        ? [
            {
              items: [{ price: priceId, quantity: 1 }],
              trial: true,
              end_date: input.trialEndUnix,
            },
            paidPhase,
          ]
        : [paidPhase];
    await stripe.subscriptionSchedules.update(created.id, {
      end_behavior: 'cancel',
      phases,
    });
    return { ok: true, scheduleId: created.id };
  } catch (error) {
    await cancelQuietly(stripe, input.subscriptionId);
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : 'Could not set the founding subscription end.',
      canceled: true,
    };
  }
}

async function cancelQuietly(
  stripe: FoundingScheduleStripe,
  subscriptionId: string,
): Promise<void> {
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch {
    // Best effort. Access overlay still locks if the offer end is reached.
  }
}

export function foundingPlanFromSubscription(
  subscription: Stripe.Subscription,
): FoundingPlan | null {
  return parseFoundingPlan(subscription.metadata?.platform_plan);
}
