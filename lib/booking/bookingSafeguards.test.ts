import { describe, expect, it } from 'vitest';
import {
  CARD_AUTHORIZATION_WINDOW_MS,
  DEFAULT_PRICE_ADJUSTMENT_TERMS,
  arrivalPriceDecision,
  bookingNeedsFreshAuthorization,
  largerHomeSqft,
  needsDelayedCardAuthorization,
  nextPriceTermsVersion,
  propertySizeMismatch,
  captureChargeLabel,
  captureBlockedForDeclinedBooking,
  cardAuthenticationNotice,
  cardDeclineNotice,
  DECLINED_BOOKING_CAPTURE_MESSAGE,
  quoteCapturePlan,
  requiresFirstVisitApproval,
  validateBookingPhotoFiles,
  visitPlacementAfterPayment,
} from '@/lib/booking/bookingSafeguards';

describe('property size mismatch', () => {
  const record = { bedrooms: 3, bathrooms: 2, sqft: 2000 };

  it('flags bedrooms, bathrooms, or square feet below the record', () => {
    expect(propertySizeMismatch({ bedrooms: 2, bathrooms: 2, sqft: 2000 }, record).reasons).toEqual(
      ['bedrooms_below_record'],
    );
    expect(
      propertySizeMismatch({ bedrooms: 3, bathrooms: 1.5, sqft: 2000 }, record).reasons,
    ).toEqual(['bathrooms_below_record']);
    expect(propertySizeMismatch({ bedrooms: 3, bathrooms: 2, sqft: 1600 }, record).reasons).toEqual(
      ['sqft_below_record'],
    );
  });

  it('does not flag a higher count or square feet within 15 percent', () => {
    expect(propertySizeMismatch({ bedrooms: 4, bathrooms: 2.5, sqft: 1700 }, record)).toEqual({
      flagged: false,
      reasons: [],
    });
  });

  it('flags a missing customer value when the record has one', () => {
    expect(
      propertySizeMismatch({ bedrooms: null, bathrooms: null, sqft: null }, record).flagged,
    ).toBe(true);
  });

  it('does not flag when there is no record', () => {
    expect(propertySizeMismatch({ bedrooms: 1, bathrooms: 1, sqft: 100 }, null).flagged).toBe(
      false,
    );
  });
});

describe('arrival price', () => {
  it('recalculates beds and baths with the offer rates', () => {
    const priced = arrivalPriceDecision({
      method: 'beds_baths',
      baseAmountCents: 5000,
      perSqftCents: 0,
      perBedroomCents: 1500,
      perBathroomCents: 1000,
      bedrooms: 3,
      bathrooms: 2,
      sqft: null,
      fallbackAmountCents: 1000,
    });
    expect(priced).toEqual({ amountCents: 5000 + 4500 + 2000, pricedFromRules: true });
  });

  it('keeps the previous amount when the service is not priced', () => {
    const priced = arrivalPriceDecision({
      method: 'flat',
      baseAmountCents: 0,
      perSqftCents: 0,
      perBedroomCents: 0,
      perBathroomCents: 0,
      bedrooms: 3,
      bathrooms: 2,
      sqft: 1800,
      fallbackAmountCents: 8800,
    });
    expect(priced).toEqual({ amountCents: 8800, pricedFromRules: false });
  });
});

describe('quote capture plan', () => {
  it('captures the due amount when it fits in the hold', () => {
    expect(
      quoteCapturePlan({
        authorizationState: 'authorized',
        authorizedCents: 12000,
        dueCents: 9000,
      }),
    ).toEqual({ action: 'capture', amountCents: 9000 });
  });

  it('captures the hold and charges the difference above it', () => {
    expect(
      quoteCapturePlan({
        authorizationState: 'authorized',
        authorizedCents: 12000,
        dueCents: 15000,
      }),
    ).toEqual({ action: 'capture_and_extra', holdCents: 12000, extraCents: 3000 });
  });

  it('charges a saved card when the visit was too far out for a hold', () => {
    expect(
      quoteCapturePlan({
        authorizationState: 'setup_saved',
        authorizedCents: null,
        dueCents: 15000,
      }),
    ).toEqual({ action: 'charge_saved_method', amountCents: 15000 });
  });

  it('retries only the unpaid remainder after the hold was already captured', () => {
    expect(
      quoteCapturePlan({
        authorizationState: 'captured_extra_due',
        authorizedCents: 12000,
        dueCents: 15000,
        balanceDueCents: 3000,
      }),
    ).toEqual({ action: 'charge_saved_method', amountCents: 3000 });
    expect(
      captureChargeLabel({
        authorizationState: 'captured_extra_due',
        dueCents: 15000,
        balanceDueCents: 3000,
      }).label,
    ).toBe('Charge $30.00 still due');
  });

  it('names the declined amount and the remainder still due', () => {
    expect(cardDeclineNotice(3000, 3000)).toBe('$30.00 was declined. $30.00 is still due.');
  });

  it('asks for customer authentication instead of calling it a decline', () => {
    expect(cardAuthenticationNotice(3000, 3000)).toBe(
      '$30.00 needs customer authentication. $30.00 is still due.',
    );
  });
});

describe('office approval gate', () => {
  it('holds the visit for a deposit or a saved card, not only a quote authorization', () => {
    expect(visitPlacementAfterPayment('pending_approval')).toBe('hold_for_approval');
    expect(visitPlacementAfterPayment('none')).toBe('finalize');
    expect(visitPlacementAfterPayment('approved')).toBe('finalize');
  });
});

describe('booking safeguards', () => {
  it('asks for approval only for a first home at or above the threshold', () => {
    expect(
      requiresFirstVisitApproval({
        enabled: true,
        thresholdSqft: 2500,
        homeSqft: largerHomeSqft(1800, 2600),
        repeatCustomer: false,
      }),
    ).toBe(true);
    expect(
      requiresFirstVisitApproval({
        enabled: true,
        thresholdSqft: 2500,
        homeSqft: 2600,
        repeatCustomer: true,
      }),
    ).toBe(false);
    expect(
      requiresFirstVisitApproval({
        enabled: false,
        thresholdSqft: 2500,
        homeSqft: 4000,
        repeatCustomer: false,
      }),
    ).toBe(false);
  });

  it('uses the default terms until the office edits them', () => {
    expect(nextPriceTermsVersion(null, 1, '  ')).toEqual({
      text: DEFAULT_PRICE_ADJUSTMENT_TERMS,
      version: 1,
    });
    expect(nextPriceTermsVersion(DEFAULT_PRICE_ADJUSTMENT_TERMS, 1, 'Updated terms')).toEqual({
      text: 'Updated terms',
      version: 2,
    });
  });

  it('delays the card hold when the visit is more than six days away', () => {
    const now = Date.parse('2026-11-01T00:00:00.000Z');
    expect(needsDelayedCardAuthorization(now + CARD_AUTHORIZATION_WINDOW_MS + 1, now)).toBe(true);
    expect(needsDelayedCardAuthorization(now + CARD_AUTHORIZATION_WINDOW_MS, now)).toBe(false);
  });

  it('authorizes a saved card once the visit is inside the hold window', () => {
    const now = Date.parse('2026-11-01T00:00:00.000Z');
    expect(
      bookingNeedsFreshAuthorization(
        {
          status: 'confirmed',
          authorizationState: 'setup_saved',
          startsAtMs: now + 2 * 24 * 60 * 60 * 1000,
          authorizationExpiresAtMs: null,
        },
        now,
      ),
    ).toBe(true);
    expect(
      bookingNeedsFreshAuthorization(
        {
          status: 'confirmed',
          authorizationState: 'authorized',
          startsAtMs: now + 2 * 24 * 60 * 60 * 1000,
          authorizationExpiresAtMs: now + 5 * 24 * 60 * 60 * 1000,
        },
        now,
      ),
    ).toBe(false);
  });

  it('tells the office a declined booking was not charged', () => {
    expect(captureBlockedForDeclinedBooking('declined')).toBe(DECLINED_BOOKING_CAPTURE_MESSAGE);
    expect(captureBlockedForDeclinedBooking('pending_approval')).toBeNull();
    expect(captureBlockedForDeclinedBooking('approved')).toBeNull();
    expect(captureBlockedForDeclinedBooking(null)).toBeNull();
  });

  it('requires the configured number of photos', () => {
    expect(validateBookingPhotoFiles([{ size: 10, type: 'image/jpeg' }], 2)).toEqual({
      ok: false,
      error: 'Add at least 2 photos of the home.',
    });
    expect(
      validateBookingPhotoFiles(
        [
          { size: 10, type: 'image/jpeg' },
          { size: 10, type: 'image/png' },
        ],
        2,
      ),
    ).toEqual({ ok: true });
    expect(
      validateBookingPhotoFiles(
        [
          { size: 10, type: 'image/jpg' },
          { size: 10, type: '' },
        ],
        1,
      ).ok,
    ).toBe(true);
    expect(validateBookingPhotoFiles([{ size: 10, type: 'text/plain' }], 1)).toEqual({
      ok: false,
      error: 'Photos must be JPG, PNG, or WebP.',
    });
  });
});
