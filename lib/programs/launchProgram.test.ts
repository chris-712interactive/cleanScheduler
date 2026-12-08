import { describe, expect, it, vi } from 'vitest';
import { applyLaunchAward, type LaunchAwardStore } from '@/lib/programs/launchProgramAward';
import {
  couponMatchesLaunchAward,
  ensureLaunchStarterCoupon,
  type LaunchStripe,
} from '@/lib/programs/launchProgramCoupon';
import { buildLaunchImpactCsv, escapeLaunchCsvCell } from '@/lib/programs/launchProgramCsv';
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
      subscriptions: { update: vi.fn() },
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
  });
});

describe('launch program award idempotency', () => {
  it('updates the subscription once and returns the same award later', async () => {
    let saved: Awaited<ReturnType<LaunchAwardStore['loadAwardByApplication']>> = null;
    const update = vi.fn().mockResolvedValue({ id: 'sub_123' });
    const stripe = {
      coupons: {
        retrieve: vi.fn().mockResolvedValue({
          id: 'coupon',
          percent_off: 100,
          duration: 'repeating',
          duration_in_months: 6,
        }),
        create: vi.fn(),
      },
      prices: { retrieve: vi.fn() },
      subscriptions: { update },
      promotionCodes: { create: vi.fn() },
    } satisfies LaunchStripe;
    const store: LaunchAwardStore = {
      loadApplication: async () => ({ id: 'app-1', status: 'winner' }),
      loadAwardByApplication: async () => saved,
      loadAwardByTenant: async () => saved,
      loadBilling: async () => ({ stripeSubscriptionId: 'sub_123' }),
      insertAward: async (draft) => {
        saved = { id: 'award-1', ...draft };
        return { ok: true, award: saved };
      },
    };

    const first = await applyLaunchAward({
      store,
      stripe,
      now: new Date('2026-12-08T12:00:00.000Z'),
      couponId: 'coupon',
      starterPriceId: null,
      applicationId: 'app-1',
      tenantId: 'tenant-1',
    });
    const second = await applyLaunchAward({
      store,
      stripe,
      now: new Date('2026-12-08T12:00:00.000Z'),
      couponId: 'coupon',
      starterPriceId: null,
      applicationId: 'app-1',
      tenantId: 'tenant-1',
    });

    expect(first.ok && first.idempotent).toBe(false);
    expect(second.ok && second.idempotent).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
    if (first.ok) {
      expect(first.award.startsOn).toBe('2026-12-08');
      expect(first.award.endsOn).toBe('2027-06-08');
      expect(first.award.appliedVia).toBe('subscription');
    }
  });
});

describe('launch program CSV guard', () => {
  it('prefixes formula characters so a spreadsheet treats the cell as text', () => {
    expect(escapeLaunchCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeLaunchCsvCell('+1')).toBe("'+1");
    expect(escapeLaunchCsvCell('-1')).toBe("'-1");
    expect(escapeLaunchCsvCell('@cmd')).toBe("'@cmd");
    expect(escapeLaunchCsvCell('\t=1')).toBe("'\t=1");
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
