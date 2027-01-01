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
    release: (
      id: string,
      params?: { preserve_cancel_date?: boolean },
    ) => Promise<Stripe.SubscriptionSchedule | unknown>;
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

function stripeResourceId(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}

function phasePriceId(phase: Stripe.SubscriptionSchedule.Phase | undefined): string | null {
  const price = phase?.items?.[0]?.price;
  if (!price) return null;
  return typeof price === 'string' ? price : price.id;
}

async function continueUnstartedFoundingSchedule(
  stripe: FoundingScheduleStripe,
  schedule: Stripe.SubscriptionSchedule,
): Promise<void> {
  const phase = schedule.phases[0];
  const priceId = phasePriceId(phase);
  if (!phase || !priceId) {
    throw new Error('The founding schedule has no price to continue.');
  }
  await stripe.subscriptionSchedules.update(schedule.id, {
    end_behavior: 'release',
    phases: [
      {
        items: [{ price: priceId, quantity: phase.items[0]?.quantity ?? 1 }],
        discounts: phase.discounts?.map((discount) => ({
          coupon: typeof discount.coupon === 'string' ? discount.coupon : discount.coupon?.id,
        })),
        start_date: phase.start_date,
        duration: { interval: 'month', interval_count: 6 },
        metadata: phase.metadata ?? undefined,
      },
      {
        items: [{ price: priceId, quantity: 1 }],
      },
    ],
  });
}

async function clearFoundingSubscriptionCancel(
  stripe: FoundingScheduleStripe,
  subscriptionId: string,
): Promise<void> {
  let subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (subscription.status === 'canceled' || subscription.status === 'incomplete_expired') {
    throw new Error('The founding subscription is no longer active.');
  }
  if (!subscription.cancel_at && !subscription.cancel_at_period_end) {
    return;
  }
  if (subscription.cancel_at) {
    await stripe.subscriptions.update(subscriptionId, { cancel_at: '' });
  } else {
    await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: false });
  }
  subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (subscription.cancel_at) {
    await stripe.subscriptions.update(subscriptionId, { cancel_at: '' });
    subscription = await stripe.subscriptions.retrieve(subscriptionId);
  }
  if (subscription.cancel_at_period_end) {
    await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: false });
    subscription = await stripe.subscriptions.retrieve(subscriptionId);
  }
  if (subscription.status === 'canceled' || subscription.status === 'incomplete_expired') {
    throw new Error('The founding subscription is no longer active.');
  }
  if (subscription.cancel_at || subscription.cancel_at_period_end) {
    throw new Error(
      'The subscription is still set to cancel after the founding schedule was released.',
    );
  }
}

/**
 * Releases the founding schedule and clears cancel_at so billing can continue.
 * A schedule that has not started yet is kept and switched to release, because
 * releasing it would drop the subscription that has not been created.
 * Safe to retry after a release that already happened.
 */
export async function releaseFoundingScheduleForYes(
  stripe: FoundingScheduleStripe,
  scheduleId: string,
): Promise<void> {
  let schedule = await stripe.subscriptionSchedules.retrieve(scheduleId);
  let subscriptionId =
    stripeResourceId(schedule.subscription) ?? stripeResourceId(schedule.released_subscription);

  if (schedule.status === 'not_started' && !subscriptionId) {
    await continueUnstartedFoundingSchedule(stripe, schedule);
    return;
  }

  if (schedule.status === 'not_started' || schedule.status === 'active') {
    const released = await stripe.subscriptionSchedules.release(scheduleId, {
      preserve_cancel_date: false,
    });
    if (released && typeof released === 'object') {
      schedule = released as Stripe.SubscriptionSchedule;
    }
    subscriptionId =
      stripeResourceId(schedule.released_subscription) ??
      stripeResourceId(schedule.subscription) ??
      subscriptionId;
  } else if (schedule.status !== 'released') {
    throw new Error('The founding schedule cannot be released.');
  }

  if (!subscriptionId) {
    const again = await stripe.subscriptionSchedules.retrieve(scheduleId);
    subscriptionId =
      stripeResourceId(again.released_subscription) ?? stripeResourceId(again.subscription);
  }
  if (!subscriptionId) {
    throw new Error(
      'The founding subscription could not be found after the schedule was released.',
    );
  }
  await clearFoundingSubscriptionCancel(stripe, subscriptionId);
}

export function foundingPlanFromSubscription(
  subscription: Stripe.Subscription,
): FoundingPlan | null {
  return parseFoundingPlan(subscription.metadata?.platform_plan);
}
