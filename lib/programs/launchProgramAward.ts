import { ensureLaunchStarterCoupon, type LaunchStripe } from '@/lib/programs/launchProgramCoupon';
import { addUtcMonths, utcDateString } from '@/lib/programs/newBusinessLaunch';

export type LaunchAwardRecord = {
  id: string;
  applicationId: string;
  tenantId: string;
  couponId: string;
  promotionCodeId: string | null;
  promotionCode: string | null;
  stripeSubscriptionId: string | null;
  appliedVia: 'subscription' | 'promotion_code';
  startsOn: string;
  endsOn: string;
};

export type LaunchAwardDraft = Omit<LaunchAwardRecord, 'id'>;

export type LaunchAwardStore = {
  loadApplication: () => Promise<{ id: string; status: string } | null>;
  loadAwardByApplication: () => Promise<LaunchAwardRecord | null>;
  loadAwardByTenant: () => Promise<LaunchAwardRecord | null>;
  loadBilling: () => Promise<{ stripeSubscriptionId: string | null } | null>;
  insertAward: (
    draft: LaunchAwardDraft,
  ) => Promise<{ ok: true; award: LaunchAwardRecord } | { ok: false; conflict: boolean }>;
};

function promotionCodeFor(applicationId: string): string {
  const compact = applicationId.replace(/-/g, '').slice(0, 10).toUpperCase();
  return `NBLP${compact}`;
}

/**
 * Applies the 6-month Starter coupon once.
 * A second call for the same application returns the saved award and does not call Stripe again.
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

  const existing = await input.store.loadAwardByApplication();
  if (existing) {
    if (existing.tenantId !== input.tenantId) {
      return {
        ok: false,
        error: 'This application already has an award on a different workspace.',
      };
    }
    return { ok: true, award: existing, idempotent: true };
  }

  const tenantAward = await input.store.loadAwardByTenant();
  if (tenantAward && tenantAward.applicationId !== input.applicationId) {
    return { ok: false, error: 'This workspace already received a launch-program award.' };
  }

  const coupon = await ensureLaunchStarterCoupon(input.stripe, {
    couponId: input.couponId,
    starterPriceId: input.starterPriceId,
  });
  if (!coupon.ok) return coupon;

  const billing = await input.store.loadBilling();
  const startsOn = utcDateString(input.now);
  const endsOn = addUtcMonths(startsOn, 6);
  let draft: LaunchAwardDraft;

  if (billing?.stripeSubscriptionId) {
    await input.stripe.subscriptions.update(billing.stripeSubscriptionId, {
      discounts: [{ coupon: coupon.couponId }],
    });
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
    const promotion = await input.stripe.promotionCodes.create({
      promotion: { type: 'coupon', coupon: coupon.couponId },
      code,
      max_redemptions: 1,
      metadata: {
        program: 'new_business_launch',
        application_id: input.applicationId,
        tenant_id: input.tenantId,
      },
    });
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

  const inserted = await input.store.insertAward(draft);
  if (inserted.ok) return { ok: true, award: inserted.award, idempotent: false };
  if (!inserted.conflict) return { ok: false, error: 'The award could not be saved.' };

  const raced = await input.store.loadAwardByApplication();
  if (raced && raced.tenantId === input.tenantId) {
    return { ok: true, award: raced, idempotent: true };
  }
  return { ok: false, error: 'The award was saved by another request. Refresh and check the row.' };
}
