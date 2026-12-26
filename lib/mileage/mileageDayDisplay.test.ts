import { describe, expect, it } from 'vitest';
import {
  formatMileageWorkDate,
  mileageDayStatusLabel,
  mileagePayLabel,
} from '@/lib/mileage/mileageDayDisplay';

describe('mileage day display', () => {
  it('formats a work date for employees', () => {
    expect(formatMileageWorkDate('2026-12-25')).toBe('Dec 25, 2026');
  });

  it('uses plain status and pay wording', () => {
    expect(mileageDayStatusLabel('draft')).toBe('Not confirmed yet');
    expect(mileageDayStatusLabel('confirmed')).toBe('Confirmed');
    expect(mileageDayStatusLabel('approved')).toBe('Approved by the office');
    expect(
      mileagePayLabel({
        reimbursementEnabled: false,
        vehicle: 'personal',
        amountLabel: '$0.00',
      }),
    ).toBe('Mileage log');
  });
});
