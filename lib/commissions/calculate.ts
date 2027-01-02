/**
 * Platform sales commission math. Amounts are integer cents.
 * Year-one is 25% of money actually paid (gross, excluding sales tax).
 * Residual is 10% of the locked monthly basis for up to 24 paid months.
 */

export const YEAR_ONE_RATE_BPS = 2500;
export const RESIDUAL_RATE_BPS = 1000;
export const HOLD_DAYS = 30;
export const YEAR_ONE_MONTHS = 12;
export const RESIDUAL_MONTHS = 24;
export const STATEMENT_TIME_ZONE = 'America/New_York';

export const LIST_MONTHLY_CENTS = {
  starter: 3900,
  business: 12900,
  pro: 29900,
} as const;

export const FOUNDING_HALF_MONTHLY_CENTS = {
  starter: 1950,
  business: 6450,
} as const;

export type CommissionPlan = keyof typeof LIST_MONTHLY_CENTS;

export function commissionCents(basisCents: number, rateBps: number): number {
  if (
    !Number.isFinite(basisCents) ||
    !Number.isFinite(rateBps) ||
    basisCents <= 0 ||
    rateBps <= 0
  ) {
    return 0;
  }
  return Math.round((basisCents * rateBps) / 10_000);
}

export function yearOneCommissionCents(
  amountPaidExTaxCents: number,
  rateBps: number = YEAR_ONE_RATE_BPS,
): number {
  return commissionCents(amountPaidExTaxCents, rateBps);
}

export function residualCommissionCents(
  monthlyBasisCents: number,
  rateBps: number = RESIDUAL_RATE_BPS,
): number {
  return commissionCents(monthlyBasisCents, rateBps);
}

export function payableAt(paidAt: Date, holdDays: number = HOLD_DAYS): Date {
  return new Date(paidAt.getTime() + holdDays * 24 * 60 * 60 * 1000);
}

export function isPayable(payableAtIso: string, now: Date = new Date()): boolean {
  return new Date(payableAtIso).getTime() <= now.getTime();
}

export function addUtcMonths(start: Date, months: number): Date {
  const next = new Date(start.getTime());
  const day = next.getUTCDate();
  next.setUTCMonth(next.getUTCMonth() + months);
  if (next.getUTCDate() < day) {
    next.setUTCDate(0);
  }
  return next;
}

export function isYearOnePayment(paidAt: Date, firstPaidAt: Date): boolean {
  if (paidAt.getTime() < firstPaidAt.getTime()) return false;
  return paidAt.getTime() < addUtcMonths(firstPaidAt, YEAR_ONE_MONTHS).getTime();
}

/** 1-based paid month index from the first successful payment. */
export function paidMonthIndex(firstPaidAt: Date, at: Date): number {
  if (at.getTime() < firstPaidAt.getTime()) return 0;
  let months =
    (at.getUTCFullYear() - firstPaidAt.getUTCFullYear()) * 12 +
    (at.getUTCMonth() - firstPaidAt.getUTCMonth());
  if (at.getUTCDate() < firstPaidAt.getUTCDate()) months -= 1;
  return months + 1;
}

export function isResidualMonth(monthIndex: number): boolean {
  return monthIndex >= 1 && monthIndex <= RESIDUAL_MONTHS;
}

export function listMonthlyCents(plan: string | null | undefined): number {
  if (plan === 'starter' || plan === 'business' || plan === 'pro') {
    return LIST_MONTHLY_CENTS[plan];
  }
  return 0;
}

export function foundingHalfMonthlyCents(plan: string | null | undefined): number {
  if (plan === 'starter' || plan === 'business') {
    return FOUNDING_HALF_MONTHLY_CENTS[plan];
  }
  return 0;
}

export function residualBasisCents(input: {
  plan: string | null | undefined;
  foundingDiscountActive: boolean;
}): number {
  if (input.foundingDiscountActive) {
    const half = foundingHalfMonthlyCents(input.plan);
    if (half > 0) return half;
  }
  return listMonthlyCents(input.plan);
}

export function proportionalReversalCents(
  originalCommissionCents: number,
  refundedExTaxCents: number,
  originalPaidExTaxCents: number,
): number {
  if (originalCommissionCents === 0 || originalPaidExTaxCents <= 0 || refundedExTaxCents <= 0) {
    return 0;
  }
  const ratio = Math.min(1, refundedExTaxCents / originalPaidExTaxCents);
  const reversed = Math.round(Math.abs(originalCommissionCents) * ratio);
  return originalCommissionCents < 0 ? reversed : -reversed;
}

export function commissionableInvoiceCents(input: {
  amountPaidCents: number;
  taxCents?: number | null;
  totalCents?: number | null;
  totalExcludingTaxCents?: number | null;
}): number {
  const paid = Math.max(0, Math.round(input.amountPaidCents));
  if (paid <= 0) return 0;
  const tax = Math.max(0, Math.round(input.taxCents ?? 0));
  if (
    input.totalExcludingTaxCents != null &&
    input.totalCents != null &&
    input.totalCents > 0 &&
    paid === input.totalCents
  ) {
    return Math.max(0, Math.round(input.totalExcludingTaxCents));
  }
  return Math.max(0, paid - tax);
}

export function commissionableCheckoutCents(input: {
  amountSubtotalCents?: number | null;
  amountTotalCents?: number | null;
  taxCents?: number | null;
}): number {
  if (input.amountSubtotalCents != null && input.amountSubtotalCents > 0) {
    return Math.round(input.amountSubtotalCents);
  }
  const total = Math.max(0, Math.round(input.amountTotalCents ?? 0));
  const tax = Math.max(0, Math.round(input.taxCents ?? 0));
  return Math.max(0, total - tax);
}

export type AttributionRole = 'sales' | 'admin' | 'super_admin' | null;

export function canLockCommissionCredit(input: {
  assignedRole: AttributionRole;
  assignedAt: Date | null;
  firstPaidAt: Date | null;
  alreadyLocked: boolean;
}): boolean {
  if (input.alreadyLocked) return false;
  if (input.assignedRole !== 'sales') return false;
  if (!input.assignedAt) return false;
  if (input.firstPaidAt && input.assignedAt.getTime() > input.firstPaidAt.getTime()) {
    return false;
  }
  return true;
}

export type ResidualStripeStatus =
  'active' | 'trialing' | 'past_due' | 'unpaid' | 'paused' | 'canceled' | 'incomplete' | string;

export function residualAllowedForStatus(input: {
  monthIndex: number;
  stripeStatus: ResidualStripeStatus | null;
  cancelAtPeriodEnd: boolean;
  periodPaid: boolean;
  prepaidPaidThrough: Date | null;
  monthStartsAt: Date;
}): boolean {
  if (!isResidualMonth(input.monthIndex) || !input.periodPaid) return false;
  if (input.prepaidPaidThrough) {
    return input.monthStartsAt.getTime() < input.prepaidPaidThrough.getTime();
  }
  const status = input.stripeStatus;
  if (!status) return false;
  if (status === 'past_due' || status === 'unpaid' || status === 'paused') return false;
  if (status === 'canceled' || status === 'incomplete_expired') {
    return input.cancelAtPeriodEnd && input.periodPaid;
  }
  return status === 'active' || status === 'trialing';
}

export function easternYearMonth(
  at: Date,
  timeZone: string = STATEMENT_TIME_ZONE,
): {
  year: number;
  month: number;
} {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return { year: Number(parts.year), month: Number(parts.month) };
}

export function yearOneLedgerKey(paymentKey: string): string {
  return `year_one:${paymentKey}`;
}

export function residualLedgerKey(attributionId: string, year: number, month: number): string {
  return `residual:${attributionId}:${year}-${String(month).padStart(2, '0')}`;
}

export function reversalLedgerKey(originalKey: string, refundKey: string): string {
  return `reversal:${originalKey}:${refundKey}`;
}

export function restorationLedgerKey(originalKey: string, disputeKey: string): string {
  return `restore:${originalKey}:${disputeKey}`;
}
