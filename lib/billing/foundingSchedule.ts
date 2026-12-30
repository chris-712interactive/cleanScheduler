import type Stripe from 'stripe';
import { resolvePlatformPriceId } from '@/lib/billing/platformPlans';
import {
  foundingCouponId,
  foundingPaidAccessStartsAt,
  parseFoundingPlan,
  type FoundingPlan,
} from '@/lib/billing/foundingOffer';

export type FoundingScheduleStripe = {
  subscriptions: {
    retrieve: (id: string) => Promise<Stripe.Subscription>;
    cancel: (id: string) => Promise<unknown>;
    update: (id: string, params: Stripe.SubscriptionUpdateParams) => Promise<unknown>;
  };
  subscriptionSchedules: {
    create: (
      params: Stripe.SubscriptionScheduleCreateParams,
      options?: { idempotencyKey?: string },
    ) => Promise<Stripe.SubscriptionSchedule>;
    update: (
      id: string,
      params: Stripe.SubscriptionScheduleUpdateParams,
    ) => Promise<Stripe.SubscriptionSchedule>;
    retrieve: (id: string) => Promise<Stripe.SubscriptionSchedule>;
    release: (id: string) => Promise<unknown>;
    list?: (params: {
      customer: string;
      limit?: number;
    }) => Promise<{ data: Stripe.SubscriptionSchedule[] }>;
  };
};

export function foundingMonthlyScheduleCreateParams(input: {
  customerId: string;
  plan: FoundingPlan;
  priceId: string;
  paymentMethodId: string;
  tenantId: string;
  tenantSlug: string;
  freeEndsAt: string | null;
  now: Date;
}): Stripe.SubscriptionScheduleCreateParams {
  const paidStarts = foundingPaidAccessStartsAt({
    now: input.now,
    freeEndsAt: input.freeEndsAt,
  });
  const startDate: number | 'now' =
    paidStarts.getTime() > input.now.getTime() + 60_000
      ? Math.floor(paidStarts.getTime() / 1000)
      : 'now';
  const couponId = foundingCouponId(input.plan);
  const params: Stripe.SubscriptionScheduleCreateParams = {
    customer: input.customerId,
    start_date: startDate,
    end_behavior: 'cancel',
    default_settings: {
      default_payment_method: input.paymentMethodId,
    },
    metadata: {
      tenant_id: input.tenantId,
      tenant_slug: input.tenantSlug,
      platform_plan: input.plan,
      billing_interval: 'month',
      checkout_kind: 'founding',
      founding_choice: 'monthly_half',
    },
    phases: [
      {
        items: [{ price: input.priceId, quantity: 1 }],
        discounts: [{ coupon: couponId }],
        duration: { interval: 'month', interval_count: 6 },
        metadata: {
          tenant_id: input.tenantId,
          platform_plan: input.plan,
          founding_choice: 'monthly_half',
        },
      },
    ],
  };
  return params;
}

function subscriptionIdFromSchedule(schedule: Stripe.SubscriptionSchedule): string | null {
  if (!schedule.subscription) return null;
  return typeof schedule.subscription === 'string'
    ? schedule.subscription
    : schedule.subscription.id;
}

export async function findExistingFoundingSchedule(
  stripe: FoundingScheduleStripe,
  input: {
    scheduleId?: string | null;
    subscriptionId?: string | null;
    customerId?: string | null;
    tenantId?: string | null;
  },
): Promise<Stripe.SubscriptionSchedule | null> {
  if (input.scheduleId) {
    try {
      return await stripe.subscriptionSchedules.retrieve(input.scheduleId);
    } catch {
      // Look up from the subscription or customer next.
    }
  }
  if (input.subscriptionId) {
    try {
      const subscription = await stripe.subscriptions.retrieve(input.subscriptionId);
      const scheduleId =
        typeof subscription.schedule === 'string'
          ? subscription.schedule
          : (subscription.schedule?.id ?? null);
      if (scheduleId) return await stripe.subscriptionSchedules.retrieve(scheduleId);
    } catch {
      // Look up from the customer next.
    }
  }
  if (input.customerId && input.tenantId && stripe.subscriptionSchedules.list) {
    const listed = await stripe.subscriptionSchedules.list({
      customer: input.customerId,
      limit: 20,
    });
    const match = listed.data.find(
      (schedule) =>
        schedule.metadata?.tenant_id === input.tenantId &&
        schedule.metadata?.founding_choice === 'monthly_half' &&
        schedule.status !== 'canceled' &&
        schedule.status !== 'released',
    );
    if (match) return match;
  }
  return null;
}

/**
 * Creates the founding monthly schedule with the end already set.
 * A retry looks up the existing schedule and does not cancel a good subscription.
 */
export async function createFoundingMonthlySchedule(
  stripe: FoundingScheduleStripe,
  input: {
    customerId: string;
    plan: FoundingPlan;
    paymentMethodId: string;
    tenantId: string;
    tenantSlug: string;
    freeEndsAt: string | null;
    existingScheduleId?: string | null;
    existingSubscriptionId?: string | null;
    now?: Date;
  },
): Promise<
  { ok: true; scheduleId: string; subscriptionId: string | null } | { ok: false; error: string }
> {
  const existing = await findExistingFoundingSchedule(stripe, {
    scheduleId: input.existingScheduleId,
    subscriptionId: input.existingSubscriptionId,
    customerId: input.customerId,
    tenantId: input.tenantId,
  });
  if (existing) {
    return {
      ok: true,
      scheduleId: existing.id,
      subscriptionId: subscriptionIdFromSchedule(existing),
    };
  }

  const priceId = resolvePlatformPriceId(input.plan, { interval: 'month' });
  if (!priceId) return { ok: false, error: 'Monthly price is not configured.' };

  try {
    const created = await stripe.subscriptionSchedules.create(
      foundingMonthlyScheduleCreateParams({
        customerId: input.customerId,
        plan: input.plan,
        priceId,
        paymentMethodId: input.paymentMethodId,
        tenantId: input.tenantId,
        tenantSlug: input.tenantSlug,
        freeEndsAt: input.freeEndsAt,
        now: input.now ?? new Date(),
      }),
      { idempotencyKey: `founding-schedule-${input.tenantId}` },
    );
    return {
      ok: true,
      scheduleId: created.id,
      subscriptionId: subscriptionIdFromSchedule(created),
    };
  } catch (error) {
    const again = await findExistingFoundingSchedule(stripe, {
      scheduleId: input.existingScheduleId,
      subscriptionId: input.existingSubscriptionId,
      customerId: input.customerId,
      tenantId: input.tenantId,
    });
    if (again) {
      return {
        ok: true,
        scheduleId: again.id,
        subscriptionId: subscriptionIdFromSchedule(again),
      };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not create the founding schedule.',
    };
  }
}

export async function releaseFoundingScheduleForYes(
  stripe: FoundingScheduleStripe,
  scheduleId: string,
): Promise<void> {
  await stripe.subscriptionSchedules.release(scheduleId);
}

export function foundingPlanFromSubscription(
  subscription: Stripe.Subscription,
): FoundingPlan | null {
  return parseFoundingPlan(subscription.metadata?.platform_plan);
}
