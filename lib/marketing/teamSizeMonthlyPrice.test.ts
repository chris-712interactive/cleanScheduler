import { describe, expect, it } from 'vitest';
import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import { COMPETITOR_PRICE_SNAPSHOTS } from '@/lib/marketing/competitorListPrices';
import {
  cleanSchedulerPriceForCleaners,
  competitorPriceForCleaners,
  monthlyPriceForTeamSize,
  teamSizePriceColumns,
  teamSizePriceLabel,
} from '@/lib/marketing/teamSizeMonthlyPrice';

function priced(id: 'cleanScheduler' | 'jobber' | 'housecallPro' | 'zenmaid', cleaners: number) {
  const quote = monthlyPriceForTeamSize(id, cleaners);
  expect(quote.status, `${id} at ${cleaners}`).toBe('priced');
  if (quote.status !== 'priced') {
    throw new Error('expected a priced quote');
  }
  return quote;
}

describe('team size monthly price', () => {
  it('prices every vendor at 2, 5, 10, and 15 cleaners from published figures', () => {
    expect(priced('cleanScheduler', 2)).toMatchObject({
      planName: 'Starter',
      monthlyUsd: PLATFORM_TIER_ENTITLEMENTS.starter.monthlyPriceUsd,
      basis: '6 field seats included',
    });
    expect(priced('cleanScheduler', 5)).toMatchObject({
      planName: 'Starter',
      monthlyUsd: PLATFORM_TIER_ENTITLEMENTS.starter.monthlyPriceUsd,
    });
    expect(priced('cleanScheduler', 10)).toMatchObject({
      planName: 'Business',
      monthlyUsd: PLATFORM_TIER_ENTITLEMENTS.business.monthlyPriceUsd,
      basis: '10 field seats included',
    });
    expect(priced('cleanScheduler', 15)).toMatchObject({
      planName: 'Pro',
      monthlyUsd: PLATFORM_TIER_ENTITLEMENTS.pro.monthlyPriceUsd,
      basis: 'Unlimited field seats',
    });

    expect(priced('jobber', 2)).toEqual({
      status: 'priced',
      planName: 'Core',
      monthlyUsd: 78,
      basis: '1 user included, plus 1 extra user at $29',
    });
    expect(priced('jobber', 5)).toEqual({
      status: 'priced',
      planName: 'Core',
      monthlyUsd: 165,
      basis: '1 user included, plus 4 extra users at $29',
    });
    expect(priced('jobber', 10)).toEqual({
      status: 'priced',
      planName: 'Connect',
      monthlyUsd: 299,
      basis: '10 users included',
    });
    expect(priced('jobber', 15)).toEqual({
      status: 'priced',
      planName: 'Connect',
      monthlyUsd: 399,
      basis: '15 users included',
    });

    expect(priced('housecallPro', 2)).toEqual({
      status: 'priced',
      planName: 'Essentials',
      monthlyUsd: 189,
      basis: '5 users included',
    });
    expect(priced('housecallPro', 5)).toEqual({
      status: 'priced',
      planName: 'Essentials',
      monthlyUsd: 189,
      basis: '5 users included',
    });
    expect(priced('housecallPro', 10)).toEqual({
      status: 'priced',
      planName: 'MAX',
      monthlyUsd: 399,
      basis: '8 users included, plus 2 extra users at $35',
    });
    expect(priced('housecallPro', 15)).toEqual({
      status: 'priced',
      planName: 'MAX',
      monthlyUsd: 574,
      basis: '8 users included, plus 7 extra users at $35',
    });

    expect(priced('zenmaid', 2)).toEqual({
      status: 'priced',
      planName: 'Pro',
      monthlyUsd: 67,
      basis: 'Pro: $39 + $14 per team member',
    });
    expect(priced('zenmaid', 5)).toEqual({
      status: 'priced',
      planName: 'Pro',
      monthlyUsd: 109,
      basis: 'Pro: $39 + $14 per team member',
    });
    expect(priced('zenmaid', 10)).toEqual({
      status: 'priced',
      planName: 'Pro',
      monthlyUsd: 179,
      basis: 'Pro: $39 + $14 per team member',
    });
    expect(priced('zenmaid', 15)).toEqual({
      status: 'priced',
      planName: 'Pro',
      monthlyUsd: 249,
      basis: 'Pro: $39 + $14 per team member',
    });
  });

  it('follows Clean Scheduler field-seat boundaries and keeps Pro open-ended', () => {
    const starterSeats = PLATFORM_TIER_ENTITLEMENTS.starter.limits.includedFieldSeats;
    const businessSeats = PLATFORM_TIER_ENTITLEMENTS.business.limits.includedFieldSeats;
    expect(starterSeats).toBe(6);
    expect(businessSeats).toBe(10);

    expect(priced('cleanScheduler', starterSeats ?? 0).planName).toBe('Starter');
    expect(priced('cleanScheduler', (starterSeats ?? 0) + 1).planName).toBe('Business');
    expect(priced('cleanScheduler', businessSeats ?? 0).planName).toBe('Business');
    expect(priced('cleanScheduler', (businessSeats ?? 0) + 1).planName).toBe('Pro');
    expect(priced('cleanScheduler', 100)).toMatchObject({
      planName: 'Pro',
      monthlyUsd: PLATFORM_TIER_ENTITLEMENTS.pro.monthlyPriceUsd,
    });
  });

  it('uses published competitor package boundaries and does not invent the rest', () => {
    expect(priced('jobber', 1)).toEqual({
      status: 'priced',
      planName: 'Core',
      monthlyUsd: 49,
      basis: '1 user included',
    });
    expect(priced('jobber', 9)).toMatchObject({ planName: 'Core', monthlyUsd: 281 });
    expect(priced('jobber', 11)).toEqual({
      status: 'priced',
      planName: 'Connect',
      monthlyUsd: 328,
      basis: '10 users included, plus 1 extra user at $29',
    });
    expect(competitorPriceForCleaners('jobber', 16)).toEqual({
      status: 'custom-quote',
      detail: '16 or more users: contact sales.',
    });
    expect(competitorPriceForCleaners('jobber', 20).status).toBe('custom-quote');

    expect(priced('housecallPro', 1)).toEqual({
      status: 'priced',
      planName: 'Basic',
      monthlyUsd: 79,
      basis: '1 user included',
    });
    expect(priced('housecallPro', 6)).toMatchObject({ planName: 'MAX', monthlyUsd: 329 });
    expect(priced('housecallPro', 8)).toEqual({
      status: 'priced',
      planName: 'MAX',
      monthlyUsd: 329,
      basis: '8 users included',
    });
    expect(priced('housecallPro', 9)).toEqual({
      status: 'priced',
      planName: 'MAX',
      monthlyUsd: 364,
      basis: '8 users included, plus 1 extra user at $35',
    });

    const zenmaid = COMPETITOR_PRICE_SNAPSHOTS.find((snapshot) => snapshot.id === 'zenmaid');
    expect(zenmaid?.plans.find((plan) => plan.name === 'Starter')?.offered).toBe(false);
    expect(zenmaid?.plans.find((plan) => plan.name === 'Pro Max')?.offered).toBe(false);
    expect(priced('zenmaid', 20)).toMatchObject({ planName: 'Pro', monthlyUsd: 319 });
    expect(competitorPriceForCleaners('zenmaid', 21)).toEqual({
      status: 'custom-quote',
      detail: '20+ team: contact ZenMaid',
    });
    expect(teamSizePriceLabel(monthlyPriceForTeamSize('zenmaid', 21))).toBe('Custom quote');
    expect(teamSizePriceLabel(monthlyPriceForTeamSize('jobber', 16))).toBe('Custom quote');
  });

  it('rejects a team size that is not a positive whole number', () => {
    expect(() => cleanSchedulerPriceForCleaners(0)).toThrow(/positive whole number/);
    expect(() => competitorPriceForCleaners('jobber', 1.5)).toThrow(/positive whole number/);
    expect(() => monthlyPriceForTeamSize('housecallPro', -2)).toThrow(/positive whole number/);
  });

  it('lists Clean Scheduler, then the three competitors, with source URLs', () => {
    const columns = teamSizePriceColumns(5);
    expect(columns.map((column) => column.id)).toEqual([
      'cleanScheduler',
      'jobber',
      'housecallPro',
      'zenmaid',
    ]);
    expect(columns[1]?.sourceUrl).toBe('https://www.getjobber.com/pricing/');
    expect(columns[2]?.sourceUrl).toBe('https://www.housecallpro.com/pricing/');
    expect(columns[3]?.sourceUrl).toBe('https://get.zenmaid.com/pricing');
    expect(columns[0]?.sourceUrl).toBe('/pricing');
  });
});
