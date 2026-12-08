import { describe, expect, it, vi } from 'vitest';
import {
  applyLaunchAward,
  type LaunchAwardRecord,
  type LaunchAwardStore,
} from '@/lib/programs/launchProgramAward';
import {
  couponMatchesLaunchAward,
  ensureLaunchStarterCoupon,
  LAUNCH_AWARD_IN_PROGRESS_MESSAGE,
  LAUNCH_AWARD_NOT_STARTER_MESSAGE,
  LAUNCH_AWARD_STRIPE_FAILED_MESSAGE,
  launchAwardIdempotencyKey,
  localLaunchStripeDouble,
  type LaunchStripe,
} from '@/lib/programs/launchProgramCoupon';
import {
  buildLaunchImpactCsv,
  escapeLaunchCsvCell,
  guardLaunchCsvFormula,
} from '@/lib/programs/launchProgramCsv';
import { buildLaunchImpactRow } from '@/lib/programs/launchProgramImpact';
import { openApplicationConflict, winnerChangeAllowed } from '@/lib/programs/launchProgramRules';
import { sniffLaunchProof } from '@/lib/programs/launchProgramProof';
import {
  validateLaunchApplicationFields,
  validateLaunchProofFile,
} from '@/lib/programs/launchProgramValidate';
import {
  isFormationDateEligible,
  LAUNCH_PROGRAM_FAQ,
  NEW_BUSINESS_LAUNCH_COUPON_ID,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
  subtractUtcMonths,
} from '@/lib/programs/newBusinessLaunch';
import { buildLaunchProgramJsonLd } from '@/lib/marketing/seoJsonLd';

const TODAY = '2026-12-08';

const validFields = {
  businessLegalName: 'Harbor Cleaning LLC',
  stateCode: 'wy',
  formedOn: '2026-06-01',
  registrationNumber: 'WY-100',
  ein: '12-3456789',
  ownerName: 'Ada Owner',
  email: 'Ada@Example.test',
  phone: '(307) 555-0100',
  city: 'Casper',
  services: 'Home cleaning',
  plansAndImpact: 'We will hire two cleaners and serve households in Casper this year.',
};

describe('launch program eligibility dates', () => {
  it('includes the anniversary day and rejects older or future dates', () => {
    expect(subtractUtcMonths('2026-12-08', 12)).toBe('2025-12-08');
    expect(subtractUtcMonths('2024-03-31', 1)).toBe('2024-02-29');
    expect(subtractUtcMonths('2023-03-31', 1)).toBe('2023-02-28');
    expect(isFormationDateEligible('2025-12-08', TODAY)).toBe(true);
    expect(isFormationDateEligible('2025-12-07', TODAY)).toBe(false);
    expect(isFormationDateEligible('2026-12-09', TODAY)).toBe(false);
    expect(isFormationDateEligible('2026-02-31', TODAY)).toBe(false);
  });
});

describe('launch program validation', () => {
  it('normalizes a complete application and rejects a stale registration date', () => {
    const ok = validateLaunchApplicationFields(validFields, TODAY);
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.value.email).toBe('ada@example.test');
    expect(ok.value.stateCode).toBe('WY');
    expect(ok.value.ein).toBe('123456789');
    expect(ok.value.phone).toBe('3075550100');
    expect(ok.value.registrationKey).toBe('wy-100');

    const stale = validateLaunchApplicationFields(
      { ...validFields, formedOn: '2020-01-01' },
      TODAY,
    );
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.code).toBe('eligibility');
  });

  it('sniffs PDF, JPEG, and PNG and rejects a renamed text file', () => {
    const png = Uint8Array.from(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    );
    expect(sniffLaunchProof(png)).toBe('image/png');
    expect(validateLaunchProofFile('proof.png', png).ok).toBe(true);
    expect(sniffLaunchProof(Uint8Array.from([0xff, 0xd8, 0xff, 0x00]))).toBe('image/jpeg');
    expect(sniffLaunchProof(Uint8Array.from(Buffer.from('%PDF-1.7')))).toBe('application/pdf');
    const fake = validateLaunchProofFile('proof.png', Uint8Array.from(Buffer.from('not an image')));
    expect(fake.ok).toBe(false);
  });
});

describe('launch program dedupe and one winner', () => {
  it('blocks a second open email or registration number in the cycle', () => {
    const existing = [{ id: 'a', email: 'ada@example.test', registrationKey: 'wy-100' }];
    expect(
      openApplicationConflict(existing, { email: 'ada@example.test', registrationKey: 'wy-200' }),
    ).toBe('email');
    expect(
      openApplicationConflict(existing, { email: 'other@example.test', registrationKey: 'wy-100' }),
    ).toBe('registration');
    expect(
      openApplicationConflict(existing, { email: 'other@example.test', registrationKey: 'wy-200' }),
    ).toBeNull();
  });

  it('allows only one winner in the cycle', () => {
    expect(
      winnerChangeAllowed({
        applicationId: 'b',
        nextStatus: 'winner',
        currentWinnerId: 'a',
      }).ok,
    ).toBe(false);
    expect(
      winnerChangeAllowed({
        applicationId: 'a',
        nextStatus: 'winner',
        currentWinnerId: 'a',
      }).ok,
    ).toBe(true);
    expect(
      winnerChangeAllowed({
        applicationId: 'b',
        nextStatus: 'alternate',
        currentWinnerId: 'a',
      }).ok,
    ).toBe(true);
  });
});

describe('launch program coupon idempotency', () => {
  it('creates the stable coupon once and reuses it', async () => {
    const created = {
      id: NEW_BUSINESS_LAUNCH_COUPON_ID,
      percent_off: 100,
      duration: 'repeating',
      duration_in_months: 6,
      applies_to: { products: ['prod_starter'] },
    };
    const retrieve = vi
      .fn()
      .mockRejectedValueOnce({ code: 'resource_missing' })
      .mockResolvedValue(created);
    const create = vi.fn().mockResolvedValue(created);
    const stripe = {
      coupons: { retrieve, create },
      prices: {
        retrieve: vi.fn().mockResolvedValue({ id: 'price_starter', product: 'prod_starter' }),
      },
      subscriptions: { retrieve: vi.fn(), update: vi.fn() },
      promotionCodes: { create: vi.fn() },
    } satisfies LaunchStripe;

    const first = await ensureLaunchStarterCoupon(stripe, {
      couponId: NEW_BUSINESS_LAUNCH_COUPON_ID,
      starterPriceId: 'price_starter',
    });
    const second = await ensureLaunchStarterCoupon(stripe, {
      couponId: NEW_BUSINESS_LAUNCH_COUPON_ID,
      starterPriceId: 'price_starter',
    });

    expect(first).toEqual({ ok: true, couponId: NEW_BUSINESS_LAUNCH_COUPON_ID });
    expect(second.ok).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      id: NEW_BUSINESS_LAUNCH_COUPON_ID,
      percent_off: 100,
      duration: 'repeating',
      duration_in_months: 6,
      name: NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
      applies_to: { products: ['prod_starter'] },
    });
    expect(couponMatchesLaunchAward(created, 'prod_starter')).toBe(true);
    expect(couponMatchesLaunchAward({ ...created, applies_to: undefined }, 'prod_starter')).toBe(
      false,
    );
    expect(
      couponMatchesLaunchAward(
        { ...created, applies_to: { products: ['prod_starter', 'prod_business'] } },
        'prod_starter',
      ),
    ).toBe(false);
    expect(couponMatchesLaunchAward(created, null)).toBe(false);
  });

  it('rejects a configured coupon that is not limited to only the Starter product', async () => {
    const create = vi.fn();
    const stripe = {
      coupons: {
        retrieve: vi.fn().mockResolvedValue({
          id: 'coupon_open',
          percent_off: 100,
          duration: 'repeating',
          duration_in_months: 6,
          applies_to: { products: [] },
        }),
        create,
      },
      prices: {
        retrieve: vi.fn().mockResolvedValue({ id: 'price_starter', product: 'prod_starter' }),
      },
      subscriptions: { retrieve: vi.fn(), update: vi.fn() },
      promotionCodes: { create: vi.fn() },
    } satisfies LaunchStripe;

    const result = await ensureLaunchStarterCoupon(stripe, {
      couponId: 'coupon_open',
      starterPriceId: 'price_starter',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('Starter product');
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps the local double off the network and limited to one product', async () => {
    const stripe = localLaunchStripeDouble('cs_nblp_starter_6mo');
    const coupon = await stripe.coupons.retrieve('cs_nblp_starter_6mo');
    const price = await stripe.prices.retrieve('price_local_starter');
    expect(couponMatchesLaunchAward(coupon, 'prod_local_starter')).toBe(true);
    expect(price.product).toBe('prod_local_starter');
    const promotion = await stripe.promotionCodes.create(
      {
        promotion: { type: 'coupon', coupon: coupon.id },
        code: 'NBLPTEST',
        max_redemptions: 1,
        metadata: {},
      },
      { idempotencyKey: 'launch-award-test' },
    );
    expect(promotion.id).toBe('promo_local_NBLPTEST');
  });
});

function starterCoupon() {
  return {
    id: 'coupon',
    percent_off: 100,
    duration: 'repeating' as const,
    duration_in_months: 6,
    applies_to: { products: ['prod_starter'] },
  };
}

function memoryAwardStore(billing: {
  stripeSubscriptionId: string | null;
  platformPlan: string | null;
}) {
  let saved: LaunchAwardRecord | null = null;
  const store: LaunchAwardStore = {
    loadApplication: async () => ({ id: 'app-1', status: 'winner' }),
    loadAwardByApplication: async () => saved,
    loadAwardByTenant: async () => (saved?.appliedVia === 'pending' ? null : saved),
    loadBilling: async () => billing,
    claimAward: async (claim) => {
      if (saved?.appliedVia === 'pending') {
        return { ok: true, claimed: false, existing: null, pending: true };
      }
      if (saved) return { ok: true, claimed: false, existing: saved, pending: false };
      saved = {
        id: 'award-1',
        applicationId: claim.applicationId,
        tenantId: claim.tenantId,
        couponId: claim.couponId,
        promotionCodeId: null,
        promotionCode: null,
        stripeSubscriptionId: null,
        appliedVia: 'pending',
        startsOn: claim.startsOn,
        endsOn: claim.endsOn,
      };
      return { ok: true, claimed: true, awardId: 'award-1' };
    },
    completeAward: async (awardId, draft) => {
      saved = { id: awardId, ...draft };
      return { ok: true, award: saved };
    },
    releaseAward: async () => {
      if (saved?.appliedVia === 'pending') saved = null;
    },
  };
  return { store, read: () => saved };
}

describe('launch program award idempotency', () => {
  const awardInput = {
    now: new Date('2026-12-08T12:00:00.000Z'),
    couponId: 'coupon',
    starterPriceId: 'price_starter',
    applicationId: 'app-1',
    tenantId: 'tenant-1',
  };

  function stripeForStarter(update = vi.fn().mockResolvedValue({ id: 'sub_123' })) {
    return {
      coupons: {
        retrieve: vi.fn().mockResolvedValue(starterCoupon()),
        create: vi.fn(),
      },
      prices: {
        retrieve: vi.fn().mockResolvedValue({ id: 'price_starter', product: 'prod_starter' }),
      },
      subscriptions: {
        retrieve: vi.fn().mockResolvedValue({
          id: 'sub_123',
          items: { data: [{ price: { id: 'price_starter', product: 'prod_starter' } }] },
        }),
        update,
      },
      promotionCodes: { create: vi.fn() },
    } satisfies LaunchStripe;
  }

  it('updates a Starter subscription once and returns the same award later', async () => {
    const update = vi.fn().mockResolvedValue({ id: 'sub_123' });
    const stripe = stripeForStarter(update);
    const { store } = memoryAwardStore({
      stripeSubscriptionId: 'sub_123',
      platformPlan: 'starter',
    });

    const first = await applyLaunchAward({ store, stripe, ...awardInput });
    const second = await applyLaunchAward({ store, stripe, ...awardInput });

    expect(first.ok && first.idempotent).toBe(false);
    expect(second.ok && second.idempotent).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]?.[2]).toEqual({
      idempotencyKey: launchAwardIdempotencyKey('app-1'),
    });
    if (first.ok) {
      expect(first.award.startsOn).toBe('2026-12-08');
      expect(first.award.endsOn).toBe('2027-06-08');
      expect(first.award.appliedVia).toBe('subscription');
    }
  });

  it('creates one promotion code when two award calls run together', async () => {
    const { store } = memoryAwardStore({ stripeSubscriptionId: null, platformPlan: null });
    const create = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { id: 'promo_1', code: 'NBLPAPP1' };
    });
    const stripe = {
      ...stripeForStarter(),
      promotionCodes: { create },
    } satisfies LaunchStripe;

    const [first, second] = await Promise.all([
      applyLaunchAward({ store, stripe, ...awardInput }),
      applyLaunchAward({ store, stripe, ...awardInput }),
    ]);

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(expect.any(Object), {
      idempotencyKey: launchAwardIdempotencyKey('app-1'),
    });
    const results = [first, second];
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(
      results.some((result) => !result.ok && result.error === LAUNCH_AWARD_IN_PROGRESS_MESSAGE),
    ).toBe(true);
  });

  it('releases the claim when Stripe fails', async () => {
    const { store, read } = memoryAwardStore({ stripeSubscriptionId: null, platformPlan: null });
    const stripe = {
      ...stripeForStarter(),
      promotionCodes: { create: vi.fn().mockRejectedValue(new Error('stripe down')) },
    } satisfies LaunchStripe;

    const result = await applyLaunchAward({ store, stripe, ...awardInput });
    expect(result).toEqual({ ok: false, error: LAUNCH_AWARD_STRIPE_FAILED_MESSAGE });
    expect(read()).toBeNull();
  });

  it('refuses a subscription that is not on Starter', async () => {
    const update = vi.fn();
    const { store, read } = memoryAwardStore({
      stripeSubscriptionId: 'sub_business',
      platformPlan: 'business',
    });
    const stripe = stripeForStarter(update);
    stripe.subscriptions.retrieve = vi.fn().mockResolvedValue({
      id: 'sub_business',
      items: { data: [{ price: { id: 'price_business', product: 'prod_business' } }] },
    });

    const result = await applyLaunchAward({ store, stripe, ...awardInput });
    expect(result).toEqual({ ok: false, error: LAUNCH_AWARD_NOT_STARTER_MESSAGE });
    expect(update).not.toHaveBeenCalled();
    expect(read()).toBeNull();
  });
});

describe('launch program CSV guard', () => {
  it('prefixes formula characters so a spreadsheet treats the cell as text', () => {
    expect(escapeLaunchCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeLaunchCsvCell('+1')).toBe("'+1");
    expect(escapeLaunchCsvCell('-1')).toBe("'-1");
    expect(escapeLaunchCsvCell('@cmd')).toBe("'@cmd");
    expect(escapeLaunchCsvCell('\t=1')).toBe("'\t=1");
    expect(guardLaunchCsvFormula('  =1+1')).toBe("'  =1+1");
    expect(guardLaunchCsvFormula(' \t@SUM(1)')).toBe("' \t@SUM(1)");
    expect(guardLaunchCsvFormula('\n+1')).toBe("'\n+1");
    expect(guardLaunchCsvFormula('\r\n-1')).toBe("'\r\n-1");
    expect(guardLaunchCsvFormula('  Harbor Cleaning')).toBe('  Harbor Cleaning');
    const csv = buildLaunchImpactCsv([
      buildLaunchImpactRow({
        cycle: '2026-12-01',
        applicants: 2,
        winnerBusiness: '=cmd',
        winnerEmail: 'winner@example.test',
        awardStarts: '2026-01-15',
        liveActive: true,
        liveSubscribed: true,
        checkins: [],
        today: '2026-08-01',
      }),
    ]);
    expect(csv).toContain("'=cmd");
    expect(csv.startsWith('Cycle,')).toBe(true);
  });
});

describe('launch program JSON-LD', () => {
  it('includes Organization and FAQPage on the production origin', () => {
    const jsonLd = buildLaunchProgramJsonLd('https://cleanscheduler.com', [...LAUNCH_PROGRAM_FAQ], {
      path: '/programs/new-business-launch',
      title: NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
      description: 'Six months of Starter for one new cleaning business each month.',
    });
    const graph = jsonLd['@graph'] as { '@type': string; url?: string }[];
    expect(graph.map((node) => node['@type'])).toEqual(
      expect.arrayContaining(['Organization', 'FAQPage']),
    );
    expect(JSON.stringify(jsonLd)).toContain(
      'https://cleanscheduler.com/programs/new-business-launch',
    );
    expect(JSON.stringify(jsonLd)).toContain('Is this a random drawing?');
  });
});
