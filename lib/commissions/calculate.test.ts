import { describe, expect, it } from 'vitest';
import {
  canLockCommissionCredit,
  commissionableCheckoutCents,
  commissionableInvoiceCents,
  foundingHalfMonthlyCents,
  isPayable,
  isResidualMonth,
  isYearOnePayment,
  listMonthlyCents,
  paidMonthIndex,
  payableAt,
  proportionalReversalCents,
  residualAllowedForStatus,
  residualBasisCents,
  residualCommissionCents,
  yearOneCommissionCents,
} from '@/lib/commissions/calculate';

describe('sales commission calculation', () => {
  it('takes 25% of actual year-one payments', () => {
    expect(yearOneCommissionCents(12_900)).toBe(3225);
    expect(yearOneCommissionCents(123_600)).toBe(30_900);
    expect(yearOneCommissionCents(0)).toBe(0);
  });

  it('takes 10% of list monthly price for residual, including yearly plans', () => {
    expect(listMonthlyCents('business')).toBe(12_900);
    expect(residualCommissionCents(listMonthlyCents('business'))).toBe(1290);
    expect(residualBasisCents({ plan: 'business', foundingDiscountActive: false })).toBe(12_900);
    expect(isResidualMonth(1)).toBe(true);
    expect(isResidualMonth(24)).toBe(true);
    expect(isResidualMonth(25)).toBe(false);
  });

  it('uses founding half-price for residual during the discount and actual payments for 25%', () => {
    expect(foundingHalfMonthlyCents('business')).toBe(6450);
    expect(yearOneCommissionCents(6450)).toBe(1613);
    expect(residualBasisCents({ plan: 'business', foundingDiscountActive: true })).toBe(6450);
    expect(residualCommissionCents(6450)).toBe(645);
    expect(residualBasisCents({ plan: 'business', foundingDiscountActive: false })).toBe(12_900);
    expect(yearOneCommissionCents(32_250)).toBe(8063);
  });

  it('holds commission for 30 days after the Stripe payment succeeds', () => {
    const paidAt = new Date('2027-01-02T15:00:00.000Z');
    const holdUntil = payableAt(paidAt);
    expect(holdUntil.toISOString()).toBe('2027-02-01T15:00:00.000Z');
    expect(isPayable(holdUntil.toISOString(), new Date('2027-02-01T14:59:59.000Z'))).toBe(false);
    expect(isPayable(holdUntil.toISOString(), new Date('2027-02-01T15:00:00.000Z'))).toBe(true);
  });

  it('reverses a proportional share of year-one and residual on refund', () => {
    expect(proportionalReversalCents(3225, 6450, 12_900)).toBe(-1613);
    expect(proportionalReversalCents(1290, 12_900, 12_900)).toBe(-1290);
    expect(proportionalReversalCents(30_900, 0, 123_600)).toBe(0);
  });

  it('stops residuals after cancellation and keeps them through a paid scheduled period', () => {
    const monthStartsAt = new Date('2027-03-01T00:00:00.000Z');
    expect(
      residualAllowedForStatus({
        monthIndex: 3,
        stripeStatus: 'canceled',
        cancelAtPeriodEnd: false,
        periodPaid: true,
        prepaidPaidThrough: null,
        monthStartsAt,
      }),
    ).toBe(false);
    expect(
      residualAllowedForStatus({
        monthIndex: 3,
        stripeStatus: 'active',
        cancelAtPeriodEnd: true,
        periodPaid: true,
        prepaidPaidThrough: null,
        monthStartsAt,
      }),
    ).toBe(true);
    expect(
      residualAllowedForStatus({
        monthIndex: 3,
        stripeStatus: 'paused',
        cancelAtPeriodEnd: false,
        periodPaid: true,
        prepaidPaidThrough: null,
        monthStartsAt,
      }),
    ).toBe(false);
    expect(
      residualAllowedForStatus({
        monthIndex: 3,
        stripeStatus: 'past_due',
        cancelAtPeriodEnd: false,
        periodPaid: false,
        prepaidPaidThrough: null,
        monthStartsAt,
      }),
    ).toBe(false);
  });

  it('attributes self-serve signups only when a sales rep already owned the lead', () => {
    const assignedAt = new Date('2027-01-01T12:00:00.000Z');
    const firstPaidAt = new Date('2027-01-10T12:00:00.000Z');
    expect(
      canLockCommissionCredit({
        assignedRole: 'sales',
        assignedAt,
        firstPaidAt,
        alreadyLocked: false,
      }),
    ).toBe(true);
    expect(
      canLockCommissionCredit({
        assignedRole: null,
        assignedAt: null,
        firstPaidAt,
        alreadyLocked: false,
      }),
    ).toBe(false);
    expect(
      canLockCommissionCredit({
        assignedRole: 'admin',
        assignedAt,
        firstPaidAt,
        alreadyLocked: false,
      }),
    ).toBe(false);
    expect(
      canLockCommissionCredit({
        assignedRole: 'sales',
        assignedAt: new Date('2027-01-11T12:00:00.000Z'),
        firstPaidAt,
        alreadyLocked: false,
      }),
    ).toBe(false);
    expect(
      canLockCommissionCredit({
        assignedRole: 'sales',
        assignedAt,
        firstPaidAt,
        alreadyLocked: true,
      }),
    ).toBe(false);
  });

  it('excludes sales tax and ignores $0 invoices', () => {
    expect(
      commissionableInvoiceCents({
        amountPaidCents: 13_932,
        taxCents: 1032,
        totalCents: 13_932,
        totalExcludingTaxCents: 12_900,
      }),
    ).toBe(12_900);
    expect(commissionableInvoiceCents({ amountPaidCents: 0, taxCents: 0 })).toBe(0);
    expect(
      commissionableCheckoutCents({ amountSubtotalCents: 32_250, amountTotalCents: 34_830 }),
    ).toBe(32_250);
  });

  it('counts year-one only inside 12 months of the first payment', () => {
    const first = new Date('2027-01-15T00:00:00.000Z');
    expect(isYearOnePayment(new Date('2027-01-15T00:00:00.000Z'), first)).toBe(true);
    expect(isYearOnePayment(new Date('2028-01-14T00:00:00.000Z'), first)).toBe(true);
    expect(isYearOnePayment(new Date('2028-01-15T00:00:00.000Z'), first)).toBe(false);
    expect(paidMonthIndex(first, new Date('2027-01-15T00:00:00.000Z'))).toBe(1);
    expect(paidMonthIndex(first, new Date('2027-02-15T00:00:00.000Z'))).toBe(2);
  });
});
