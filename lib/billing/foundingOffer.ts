import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { PlatformPlanTier } from '@/lib/billing/platformPlanTier';

type Admin = SupabaseClient<Database>;

export const FOUNDING_OFFER_CAP = 5;
export const FOUNDING_FREE_DAYS = 30;
export const FOUNDING_PAID_MONTHS = 6;
export const FOUNDING_PURGE_GRACE_DAYS = 90;
export const FOUNDING_REMINDER_DAYS = [21, 3] as const;
export const FOUNDING_DELETION_WARNING_DAYS = 7;

export const FOUNDING_HALF_PRICE_CENTS = {
  starter: 1950,
  business: 6450,
} as const;

export const FOUNDING_PREPAID_CENTS = {
  starter: 9750,
  business: 32250,
} as const;

export const FOUNDING_REGULAR_CENTS = {
  starter: 3900,
  business: 12900,
} as const;

export const FOUNDING_STARTER_COUPON_ID = 'cs_founding_starter_half_6mo';
export const FOUNDING_BUSINESS_COUPON_ID = 'cs_founding_business_half_6mo';

export type FoundingPlan = 'starter' | 'business';
export type FoundingChoice = 'monthly_half' | 'prepaid';
export type FoundingStatus =
  'marked' | 'checkout_pending' | 'paid' | 'continued' | 'locked' | 'refunded';

export type FoundingOfferRow = Database['public']['Tables']['founding_offers']['Row'];

export function isFoundingPlan(value: string | null | undefined): value is FoundingPlan {
  return value === 'starter' || value === 'business';
}

export function isFoundingChoice(value: string | null | undefined): value is FoundingChoice {
  return value === 'monthly_half' || value === 'prepaid';
}

export function foundingCouponId(plan: FoundingPlan): string {
  return plan === 'starter' ? FOUNDING_STARTER_COUPON_ID : FOUNDING_BUSINESS_COUPON_ID;
}

export function foundingHalfPriceLabel(plan: FoundingPlan): string {
  return plan === 'starter' ? '$19.50' : '$64.50';
}

export function foundingPrepaidLabel(plan: FoundingPlan): string {
  return plan === 'starter' ? '$97.50' : '$322.50';
}

export function foundingRegularPriceLabel(plan: FoundingPlan): string {
  return plan === 'starter' ? '$39' : '$129';
}

export function foundingRegularPriceMonthlyLabel(plan: FoundingPlan): string {
  return `${foundingRegularPriceLabel(plan)}/month`;
}

export function parseFoundingPlan(raw: string | null | undefined): FoundingPlan | null {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  return isFoundingPlan(value) ? value : null;
}

export function parseFoundingChoice(raw: string | null | undefined): FoundingChoice | null {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  return isFoundingChoice(value) ? value : null;
}

export function isMissingFoundingSchema(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  const text = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === '42703' ||
    error.code === 'PGRST205' ||
    error.code === 'PGRST204' ||
    error.code === 'PGRST202' ||
    text.includes('could not find the table') ||
    (text.includes('could not find the') && text.includes('column')) ||
    (text.includes('could not find the function') && text.includes('founding'))
  );
}

export async function loadFoundingOffer(
  admin: Admin,
  tenantId: string,
): Promise<{ offer: FoundingOfferRow | null; schemaMissing: boolean }> {
  try {
    const { data, error } = await admin
      .from('founding_offers')
      .select('*')
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (error) {
      if (isMissingFoundingTableOrColumn(error)) {
        return { offer: null, schemaMissing: true };
      }
      throw error;
    }
    return { offer: data, schemaMissing: false };
  } catch (error) {
    if (
      isMissingFoundingTableOrColumn(error as { code?: string | null; message?: string | null })
    ) {
      return { offer: null, schemaMissing: true };
    }
    throw error;
  }
}

function isMissingFoundingTableOrColumn(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  const text = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === '42703' ||
    error.code === 'PGRST205' ||
    error.code === 'PGRST204' ||
    text.includes('could not find the table') ||
    (text.includes('could not find the') && text.includes('column'))
  );
}

export async function loadFoundingOffersByTenantIds(
  admin: Admin,
  tenantIds: string[],
): Promise<Map<string, FoundingOfferRow>> {
  const map = new Map<string, FoundingOfferRow>();
  if (tenantIds.length === 0) return map;
  try {
    const { data, error } = await admin
      .from('founding_offers')
      .select('*')
      .in('tenant_id', tenantIds);
    if (error) {
      return map;
    }
    for (const row of data ?? []) {
      map.set(row.tenant_id, row);
    }
    return map;
  } catch {
    return map;
  }
}

export function foundingOfferIsPaid(offer: FoundingOfferRow | null | undefined): boolean {
  return Boolean(offer?.first_paid_at);
}

export function foundingFirstPaymentPending(offer: FoundingOfferRow | null | undefined): boolean {
  return Boolean(offer?.first_payment_pending_at && !offer.first_paid_at);
}

export function foundingBlocksPlanChange(offer: FoundingOfferRow | null | undefined): boolean {
  if (!offer) return false;
  if (offer.status === 'continued' || offer.continue_yes_at) return false;
  return (
    offer.status === 'paid' || offer.status === 'checkout_pending' || Boolean(offer.paid_started_at)
  );
}

export function foundingHidesStandardPicker(offer: FoundingOfferRow | null | undefined): boolean {
  if (!offer) return false;
  if (offer.continue_yes_at || offer.status === 'continued') return false;
  return true;
}

export function foundingPaidAccessActive(
  offer: FoundingOfferRow | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!offer?.first_paid_at || !offer.offer_ends_at) return false;
  if (offer.continue_yes_at || offer.status === 'continued') return false;
  if (offer.status === 'refunded') return false;
  const freeEnds = offer.free_ends_at ? new Date(offer.free_ends_at).getTime() : 0;
  const offerEnds = new Date(offer.offer_ends_at).getTime();
  if (Number.isNaN(offerEnds)) return false;
  if (now.getTime() < freeEnds) return false;
  return now.getTime() < offerEnds;
}

export function foundingShouldLock(
  offer: FoundingOfferRow | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!offer?.first_paid_at || !offer.offer_ends_at) return false;
  if (offer.continue_yes_at || offer.status === 'continued') return false;
  if (offer.status === 'refunded') return true;
  const offerEnds = new Date(offer.offer_ends_at).getTime();
  if (Number.isNaN(offerEnds)) return false;
  return now.getTime() >= offerEnds;
}

export function foundingUsesNinetyDayRetention(
  offer: FoundingOfferRow | null | undefined,
): boolean {
  return Boolean(offer?.first_paid_at);
}

export function addUtcMonthsClamped(start: Date, months: number): Date {
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth() + months;
  const day = start.getUTCDate();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(day, lastDay),
      start.getUTCHours(),
      start.getUTCMinutes(),
      start.getUTCSeconds(),
      start.getUTCMilliseconds(),
    ),
  );
}

export function foundingOfferEndsAt(paidAccessStartsAt: Date): Date {
  return addUtcMonthsClamped(paidAccessStartsAt, FOUNDING_PAID_MONTHS);
}

/** Six paid months end from the free-day end, or from today if those days are over. */
export function foundingChoicePaidMonthsEnd(input: {
  now: Date;
  freeEndsAt: string | null | undefined;
}): Date {
  return foundingOfferEndsAt(foundingPaidAccessStartsAt(input));
}

export function foundingPaidAccessStartsAt(input: {
  now: Date;
  freeEndsAt: string | null | undefined;
}): Date {
  const freeEnds = input.freeEndsAt ? new Date(input.freeEndsAt) : null;
  if (freeEnds && !Number.isNaN(freeEnds.getTime()) && freeEnds.getTime() > input.now.getTime()) {
    return freeEnds;
  }
  return input.now;
}

/** Whole days to add with the existing trial extension so the trial ends 30 days after signup. */
export function foundingDaysToReachThirtyFromSignup(input: {
  signupAt: string | null | undefined;
  trialEndsAt: string | null | undefined;
  now: Date;
}): number | null {
  if (!input.signupAt) return null;
  const signup = new Date(input.signupAt);
  if (Number.isNaN(signup.getTime())) return null;
  const target = new Date(signup);
  target.setUTCDate(target.getUTCDate() + FOUNDING_FREE_DAYS);
  const currentEndMs = input.trialEndsAt ? new Date(input.trialEndsAt).getTime() : Number.NaN;
  const base =
    Number.isFinite(currentEndMs) && currentEndMs > input.now.getTime()
      ? new Date(currentEndMs)
      : input.now;
  const ms = target.getTime() - base.getTime();
  const days = Math.ceil(ms / (1000 * 60 * 60 * 24));
  if (days < 1) return 0;
  if (days > 90) return null;
  return days;
}

export function foundingMonthlyInvoiceDates(paidAccessStartsAt: Date): Date[] {
  return Array.from({ length: FOUNDING_PAID_MONTHS }, (_, index) =>
    addUtcMonthsClamped(paidAccessStartsAt, index),
  );
}

export function foundingSeventhInvoiceWouldFallOn(paidAccessStartsAt: Date): Date {
  return addUtcMonthsClamped(paidAccessStartsAt, FOUNDING_PAID_MONTHS);
}

export function foundingCheckoutMetadata(input: {
  tenantId: string;
  tenantSlug: string;
  plan: FoundingPlan;
  choice: FoundingChoice | 'continue_yes';
}): Record<string, string> {
  return {
    tenant_id: input.tenantId,
    tenant_slug: input.tenantSlug,
    platform_plan: input.plan,
    billing_interval: 'month',
    checkout_kind: 'founding',
    founding_choice: input.choice,
  };
}

export function isFoundingCheckoutKind(kind: string | null | undefined): boolean {
  return kind === 'founding';
}

export function foundingPlanFromTier(tier: PlatformPlanTier | null): FoundingPlan | null {
  if (tier === 'starter' || tier === 'business') return tier;
  return null;
}
