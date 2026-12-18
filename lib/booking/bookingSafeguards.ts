import {
  priceInstantOffer,
  type InstantOfferPriceInput,
  type InstantPricingMethod,
} from '@/lib/booking/priceInstantOffer';
import { PHOTO_DECLARED_TYPES } from '@/lib/images/imageFiles';

/** Card networks typically drop an uncaptured authorization after about 7 days. */
export const CARD_AUTHORIZATION_WINDOW_MS = 6 * 24 * 60 * 60 * 1000;

export const CARD_AUTHORIZATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** Customer square feet at or under this fraction of the record is a mismatch. */
export const SQFT_MISMATCH_RATIO = 0.85;

export const RENTCAST_MONTHLY_CALL_LIMIT = 50;

export const PROPERTY_LOOKUP_IP_LIMIT = 20;

export const PROPERTY_LOOKUP_IP_WINDOW_SECONDS = 60 * 60;

export const DEFAULT_PRICE_ADJUSTMENT_TERMS =
  'The price is based on the home details you provide. If the home is different when we arrive, the price may be adjusted or the visit may be rescheduled.';

export const CUSTOMER_ARRIVAL_NOTE = "We'll confirm the home details when we arrive.";

export const PRICE_TERMS_MAX_LENGTH = 2000;

export type HomeSize = {
  bedrooms: number | null;
  bathrooms: number | null;
  sqft: number | null;
};

export type SizeMismatch = {
  flagged: boolean;
  reasons: string[];
};

function finiteOrNull(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return value;
}

/** Lower than the public record. Higher values are not flagged. Missing record fields are ignored. */
export function propertySizeMismatch(customer: HomeSize, record: HomeSize | null): SizeMismatch {
  if (!record) return { flagged: false, reasons: [] };
  const reasons: string[] = [];
  const recordBeds = finiteOrNull(record.bedrooms);
  const customerBeds = finiteOrNull(customer.bedrooms);
  if (recordBeds != null && (customerBeds == null || customerBeds < recordBeds)) {
    reasons.push('bedrooms_below_record');
  }
  const recordBaths = finiteOrNull(record.bathrooms);
  const customerBaths = finiteOrNull(customer.bathrooms);
  if (recordBaths != null && (customerBaths == null || customerBaths < recordBaths - 0.05)) {
    reasons.push('bathrooms_below_record');
  }
  const recordSqft = finiteOrNull(record.sqft);
  const customerSqft = finiteOrNull(customer.sqft);
  if (
    recordSqft != null &&
    recordSqft > 0 &&
    (customerSqft == null || customerSqft < recordSqft * SQFT_MISMATCH_RATIO)
  ) {
    reasons.push('sqft_below_record');
  }
  return { flagged: reasons.length > 0, reasons };
}

/** The larger known size, so under-reporting does not skip the approval gate. */
export function largerHomeSqft(
  customerSqft: number | null,
  recordSqft: number | null,
): number | null {
  const values = [customerSqft, recordSqft].filter(
    (value): value is number => value != null && Number.isFinite(value) && value > 0,
  );
  if (values.length === 0) return null;
  return Math.max(...values);
}

export function requiresFirstVisitApproval(input: {
  enabled: boolean;
  thresholdSqft: number | null;
  homeSqft: number | null;
  repeatCustomer: boolean;
}): boolean {
  if (!input.enabled || input.repeatCustomer) return false;
  if (input.thresholdSqft == null || input.thresholdSqft <= 0) return false;
  if (input.homeSqft == null) return false;
  return input.homeSqft >= input.thresholdSqft;
}

export function needsDelayedCardAuthorization(startsAtMs: number, nowMs: number): boolean {
  return startsAtMs - nowMs > CARD_AUTHORIZATION_WINDOW_MS;
}

export function displayedPriceTerms(stored: string | null | undefined): string {
  const text = stored?.trim();
  return text ? text : DEFAULT_PRICE_ADJUSTMENT_TERMS;
}

export function nextPriceTermsVersion(
  currentText: string | null | undefined,
  currentVersion: number,
  submitted: string,
): { text: string; version: number } {
  const text = submitted.trim().slice(0, PRICE_TERMS_MAX_LENGTH) || DEFAULT_PRICE_ADJUSTMENT_TERMS;
  const previous = displayedPriceTerms(currentText);
  const version = Number.isFinite(currentVersion) && currentVersion >= 1 ? currentVersion : 1;
  if (text === previous) return { text, version };
  return { text, version: version + 1 };
}

export function amountDueForBooking(input: {
  priceCents: number;
  quotedAmountCents: number | null;
  adjustedAmountCents: number | null;
}): number {
  if (input.adjustedAmountCents != null && input.adjustedAmountCents >= 0) {
    return input.adjustedAmountCents;
  }
  if (input.quotedAmountCents != null && input.quotedAmountCents >= 0) {
    return input.quotedAmountCents;
  }
  return Math.max(0, input.priceCents);
}

export type QuoteCapturePlan =
  | { action: 'nothing_due' }
  | { action: 'already_captured' }
  | { action: 'capture'; amountCents: number }
  | { action: 'capture_and_extra'; holdCents: number; extraCents: number }
  | { action: 'charge_saved_method'; amountCents: number };

/**
 * Manual capture cannot exceed the hold. A higher arrival price captures the
 * hold and charges the difference on the saved card. A saved card with no hold
 * is charged once for the full amount. A failed difference is retried for the
 * unpaid remainder only.
 */
export function quoteCapturePlan(input: {
  authorizationState: string;
  authorizedCents: number | null;
  dueCents: number;
  balanceDueCents?: number | null;
}): QuoteCapturePlan {
  if (input.authorizationState === 'captured' || input.authorizationState === 'cancelled') {
    return { action: 'already_captured' };
  }
  if (input.authorizationState === 'captured_extra_due') {
    const remainder = input.balanceDueCents ?? 0;
    if (remainder <= 0) return { action: 'already_captured' };
    return { action: 'charge_saved_method', amountCents: remainder };
  }
  if (input.dueCents <= 0) return { action: 'nothing_due' };
  const held =
    input.authorizationState === 'authorized' &&
    input.authorizedCents != null &&
    input.authorizedCents > 0
      ? input.authorizedCents
      : null;
  if (held == null) return { action: 'charge_saved_method', amountCents: input.dueCents };
  if (input.dueCents <= held) return { action: 'capture', amountCents: input.dueCents };
  return {
    action: 'capture_and_extra',
    holdCents: held,
    extraCents: input.dueCents - held,
  };
}

/** Office approval holds the visit for every payment mode, including a deposit or a saved card. */
export function visitPlacementAfterPayment(
  reviewStatus: string | null | undefined,
): 'hold_for_approval' | 'finalize' {
  return reviewStatus === 'pending_approval' ? 'hold_for_approval' : 'finalize';
}

export function captureChargeLabel(input: {
  authorizationState: string;
  dueCents: number;
  balanceDueCents: number;
}): { cents: number; label: string } {
  if (input.authorizationState === 'captured_extra_due') {
    return {
      cents: Math.max(0, input.balanceDueCents),
      label: `Charge $${(Math.max(0, input.balanceDueCents) / 100).toFixed(2)} still due`,
    };
  }
  return {
    cents: input.dueCents,
    label: `Capture $${(input.dueCents / 100).toFixed(2)}`,
  };
}

function officeMoney(cents: number): string {
  return `$${(Math.max(0, cents) / 100).toFixed(2)}`;
}

/** Office copy after a card decline. Names the amount that failed and what is still due. */
export function cardDeclineNotice(attemptedCents: number, remainderCents: number): string {
  return `${officeMoney(attemptedCents)} was declined. ${officeMoney(remainderCents)} is still due.`;
}

/** Shown on the review list after a decline refund fails, and on the retry. */
export const DEPOSIT_REFUND_FAILED_MESSAGE =
  'The deposit refund failed, so this booking is still waiting. Retry the refund.';

/** Shown on the capture form when the office already declined the booking. */
export const DECLINED_BOOKING_CAPTURE_MESSAGE =
  'This booking was declined, so the card was not charged.';

export function captureBlockedForDeclinedBooking(
  reviewStatus: string | null | undefined,
): string | null {
  if (reviewStatus === 'declined') return DECLINED_BOOKING_CAPTURE_MESSAGE;
  return null;
}

/** The bank asked the customer to confirm the charge. This is not a decline. */
export function cardAuthenticationNotice(attemptedCents: number, remainderCents: number): string {
  return `${officeMoney(attemptedCents)} needs customer authentication. ${officeMoney(remainderCents)} is still due.`;
}

export function bookingNeedsFreshAuthorization(
  input: {
    status: string;
    authorizationState: string;
    startsAtMs: number;
    authorizationExpiresAtMs: number | null;
  },
  nowMs: number,
): boolean {
  if (input.status !== 'confirmed') return false;
  if (input.startsAtMs <= nowMs) return false;
  if (input.startsAtMs - nowMs > CARD_AUTHORIZATION_WINDOW_MS) return false;
  if (input.authorizationState === 'setup_saved') return true;
  if (input.authorizationState !== 'authorized') return false;
  if (input.authorizationExpiresAtMs == null) return true;
  return input.authorizationExpiresAtMs <= nowMs + 36 * 60 * 60 * 1000;
}

export function arrivalPriceDecision(
  input: InstantOfferPriceInput & { fallbackAmountCents: number },
): { amountCents: number; pricedFromRules: boolean } {
  const priced = priceInstantOffer(input);
  if ('error' in priced) {
    return { amountCents: input.fallbackAmountCents, pricedFromRules: false };
  }
  return { amountCents: priced.amountCents, pricedFromRules: true };
}

export function validateBookingPhotoFiles(
  files: Array<{ size: number; type: string }>,
  minCount: number,
): { ok: true } | { ok: false; error: string } {
  const present = files.filter((file) => file.size > 0);
  const min = Math.min(6, Math.max(1, minCount));
  if (present.length < min) {
    return { ok: false, error: `Add at least ${min} photo${min === 1 ? '' : 's'} of the home.` };
  }
  if (present.length > 6) return { ok: false, error: 'Upload up to 6 photos.' };
  for (const file of present) {
    if (!PHOTO_DECLARED_TYPES.has(file.type)) {
      return { ok: false, error: 'Photos must be JPG, PNG, or WebP.' };
    }
    if (file.size > 5 * 1024 * 1024) {
      return { ok: false, error: 'Each photo must be 5MB or smaller.' };
    }
  }
  return { ok: true };
}

export type PricingMethod = InstantPricingMethod;
