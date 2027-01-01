import { describe, expect, it } from 'vitest';
import {
  cleanerPayMissingRateUserIds,
  cleanerPayRateMissing,
} from '@/lib/reports/cleanerPayMissingRate';

describe('cleanerPayRateMissing', () => {
  it('flags a missing profile and a zero rate for the pay type', () => {
    expect(cleanerPayRateMissing(undefined)).toBe(true);
    expect(
      cleanerPayRateMissing({
        userId: 'a',
        payType: 'hourly',
        hourlyRateCents: 0,
        flatPerJobCents: 0,
        commissionBps: 0,
      }),
    ).toBe(true);
    expect(
      cleanerPayRateMissing({
        userId: 'a',
        payType: 'hourly',
        hourlyRateCents: 1800,
        flatPerJobCents: 0,
        commissionBps: 0,
      }),
    ).toBe(false);
  });

  it('lists only cleaners without a usable rate', () => {
    expect(
      cleanerPayMissingRateUserIds(
        ['a', 'b'],
        [
          {
            userId: 'a',
            payType: 'per_job',
            hourlyRateCents: 0,
            flatPerJobCents: 4500,
            commissionBps: 0,
          },
        ],
      ),
    ).toEqual(['b']);
  });
});
