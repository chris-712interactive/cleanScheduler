import {
  ensureLaunchStarterCoupon,
  LAUNCH_AWARD_IN_PROGRESS_MESSAGE,
  LAUNCH_AWARD_NOT_STARTER_MESSAGE,
  LAUNCH_AWARD_STRIPE_FAILED_MESSAGE,
  launchAwardIdempotencyKey,
  starterProductId,
  subscriptionPriceAndProduct,
  subscriptionQualifiesForLaunchAward,
  type LaunchStripe,
} from '@/lib/programs/launchProgramCoupon';
import { addUtcMonths, utcDateString } from '@/lib/programs/newBusinessLaunch';

export type LaunchAwardAppliedVia = 'subscription' | 'promotion_code';

export type LaunchAwardRecord = {
  id: string;
  applicationId: string;
  tenantId: string;
  couponId: string;
  promotionCodeId: string | null;
  promotionCode: string | null;
  stripeSubscriptionId: string | null;
  appliedVia: LaunchAwardAppliedVia | 'pending';
  startsOn: string;
  endsOn: string;
};

export type LaunchAwardDraft = Omit<LaunchAwardRecord, 'id' | 'appliedVia'> & {
  appliedVia: LaunchAwardAppliedVia;
};

export type LaunchAwardClaim = {
  applicationId: string;
  tenantId: string;
  couponId: string;
  startsOn: string;
  endsOn: string;
};

export type LaunchBillingSnapshot = {
  stripeSubscriptionId: string | null;
  platformPlan: string | null;
};

export type LaunchAwardStore = {
  loadApplication: () => Promise<{ id: string; status: string } | null>;
  loadAwardByApplication: () => Promise<LaunchAwardRecord | null>;
  loadAwardByTenant: () => Promise<LaunchAwardRecord | null>;
  loadBilling: () => Promise<LaunchBillingSnapshot | null>;
  /** Insert the pending award row. Must win the unique application id before Stripe is called. */
  claimAward: (
    claim: LaunchAwardClaim,
  ) => Promise<
    | { ok: true; claimed: true; awardId: string }
    | { ok: true; claimed: false; existing: LaunchAwardRecord | null; pending: boolean }
    | { ok: false; error: string }
  >;
  completeAward: (
    awardId: string,
    draft: LaunchAwardDraft,
  ) => Promise<{ ok: true; award: LaunchAwardRecord } | { ok: false; error: string }>;
  releaseAward: (awardId: string) => Promise<void>;
};

function promotionCodeFor(applicationId: string): string {
  const compact = applicationId.replace(/-/g, '').slice(0, 10).toUpperCase();
  return `NBLP${compact}`;
}

function completedAward(award: LaunchAwardRecord | null): LaunchAwardRecord | null {
  if (!award || award.appliedVia === 'pending') return null;
  return award;
}

/**
 * Claims the award row, then calls Stripe once.
 * A second in-flight call sees the pending claim and does not create another promotion code.
 */
export async function applyLaunchAward(input: {
  store: LaunchAwardStore;
  stripe: LaunchStripe;
  now: Date;
  couponId: string;
  starterPriceId: string | null;
  applicationId: string;
  tenantId: string;
}): Promise<
  { ok: true; award: LaunchAwardRecord; idempotent: boolean } | { ok: false; error: string }
> {
  const application = await input.store.loadApplication();
  if (!application || application.id !== input.applicationId) {
    return { ok: false, error: 'That application was not found.' };
  }
  if (application.status !== 'winner') {
    return { ok: false, error: 'Only the monthly winner can receive the award.' };
  }

  const existing = completedAward(await input.store.loadAwardByApplication());
  if (existing) {
    if (existing.tenantId !== input.tenantId) {
      return {
        ok: false,
        error: 'This application already has an award on a different workspace.',
      };
    }
    return { ok: true, award: existing, idempotent: true };
  }

  const tenantAward = completedAward(await input.store.loadAwardByTenant());
  if (tenantAward && tenantAward.applicationId !== input.applicationId) {
    return { ok: false, error: 'This workspace already received a launch-program award.' };
  }

  const startsOn = utcDateString(input.now);
  const endsOn = addUtcMonths(startsOn, 6);
  const claim = await input.store.claimAward({
    applicationId: input.applicationId,
    tenantId: input.tenantId,
    couponId: input.couponId,
    startsOn,
    endsOn,
  });
  if (!claim.ok) return claim;
  if (!claim.claimed) {
    if (claim.pending) return { ok: false, error: LAUNCH_AWARD_IN_PROGRESS_MESSAGE };
    if (claim.existing && claim.existing.tenantId === input.tenantId) {
      return { ok: true, award: claim.existing, idempotent: true };
    }
    return { ok: false, error: 'This workspace already received a launch-program award.' };
  }

  const awardId = claim.awardId;
  try {
    const coupon = await ensureLaunchStarterCoupon(input.stripe, {
      couponId: input.couponId,
      starterPriceId: input.starterPriceId,
    });
    if (!coupon.ok) {
      await input.store.releaseAward(awardId);
      return coupon;
    }

    const billing = await input.store.loadBilling();
    const idempotencyKey = launchAwardIdempotencyKey(input.applicationId);
    let draft: LaunchAwardDraft;

    if (billing?.stripeSubscriptionId) {
      const subscription = await input.stripe.subscriptions.retrieve(billing.stripeSubscriptionId);
      const price = subscriptionPriceAndProduct(subscription);
      let starterProduct: string | null = null;
      if (input.starterPriceId) {
        const starterPrice = await input.stripe.prices.retrieve(input.starterPriceId);
        starterProduct = starterProductId(starterPrice);
      }
      if (
        !subscriptionQualifiesForLaunchAward({
          platformPlan: billing.platformPlan,
          priceId: price.priceId,
          productId: price.productId,
          starterPriceId: input.starterPriceId,
          starterProductId: starterProduct,
        })
      ) {
        await input.store.releaseAward(awardId);
        return { ok: false, error: LAUNCH_AWARD_NOT_STARTER_MESSAGE };
      }
      await input.stripe.subscriptions.update(
        billing.stripeSubscriptionId,
        { discounts: [{ coupon: coupon.couponId }] },
        { idempotencyKey },
      );
      draft = {
        applicationId: input.applicationId,
        tenantId: input.tenantId,
        couponId: coupon.couponId,
        promotionCodeId: null,
        promotionCode: null,
        stripeSubscriptionId: billing.stripeSubscriptionId,
        appliedVia: 'subscription',
        startsOn,
        endsOn,
      };
    } else {
      const code = promotionCodeFor(input.applicationId);
      const promotion = await input.stripe.promotionCodes.create(
        {
          promotion: { type: 'coupon', coupon: coupon.couponId },
          code,
          max_redemptions: 1,
          metadata: {
            program: 'new_business_launch',
            application_id: input.applicationId,
            tenant_id: input.tenantId,
          },
        },
        { idempotencyKey },
      );
      draft = {
        applicationId: input.applicationId,
        tenantId: input.tenantId,
        couponId: coupon.couponId,
        promotionCodeId: promotion.id,
        promotionCode: promotion.code,
        stripeSubscriptionId: null,
        appliedVia: 'promotion_code',
        startsOn,
        endsOn,
      };
    }

    const completed = await input.store.completeAward(awardId, draft);
    if (!completed.ok) {
      await input.store.releaseAward(awardId);
      return completed;
    }
    return { ok: true, award: completed.award, idempotent: false };
  } catch {
    await input.store.releaseAward(awardId);
    return { ok: false, error: LAUNCH_AWARD_STRIPE_FAILED_MESSAGE };
  }
}
