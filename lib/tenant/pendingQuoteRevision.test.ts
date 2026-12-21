import { describe, expect, it } from 'vitest';
import {
  customerCanOpenSupersedingQuote,
  customerQuoteResponseDenied,
  nextQuoteVersionNumber,
  pendingQuoteEditCreatesVersion,
  SUPERSEDED_QUOTE_RESPONSE_ERROR,
  supersededQuoteEditDenied,
  supersededQuotePaymentDenied,
} from './pendingQuoteRevision';

describe('pending quote revision', () => {
  it('creates a new version only when editing a pending sent quote', () => {
    expect(pendingQuoteEditCreatesVersion('sent')).toBe(true);
    expect(pendingQuoteEditCreatesVersion('draft')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('accepted')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('declined')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('expired')).toBe(false);
  });

  it('increments from the highest version in the quote group', () => {
    expect(nextQuoteVersionNumber(1, 1)).toBe(2);
    expect(nextQuoteVersionNumber(2, 2)).toBe(3);
    expect(nextQuoteVersionNumber(1, 4)).toBe(5);
    expect(nextQuoteVersionNumber(3, null)).toBe(4);
  });

  it('marks superseded quotes as closed for edit, response, and unpaid replacement', () => {
    expect(supersededQuoteEditDenied(null)).toBeNull();
    expect(supersededQuoteEditDenied('newer')).toMatch(/newer version/i);

    expect(
      customerQuoteResponseDenied({
        status: 'sent',
        isLocked: false,
        supersededByQuoteId: null,
      }),
    ).toBeNull();
    expect(
      customerQuoteResponseDenied({
        status: 'sent',
        isLocked: false,
        supersededByQuoteId: 'newer',
      }),
    ).toBe(SUPERSEDED_QUOTE_RESPONSE_ERROR);
    expect(
      customerQuoteResponseDenied({
        status: 'accepted',
        isLocked: true,
        supersededByQuoteId: null,
      }),
    ).toMatch(/not open/i);

    expect(
      supersededQuotePaymentDenied({
        quoteStatus: 'sent',
        supersededByQuoteId: 'newer',
      }),
    ).toBe(SUPERSEDED_QUOTE_RESPONSE_ERROR);
    expect(
      supersededQuotePaymentDenied({
        quoteStatus: 'accepted',
        supersededByQuoteId: 'newer',
      }),
    ).toBeNull();
  });

  it('links a customer to the newer quote only inside the same tenant and customer', () => {
    expect(
      customerCanOpenSupersedingQuote({
        newerQuoteId: 'new',
        newerTenantId: 't1',
        newerCustomerId: 'c1',
        newerStatus: 'sent',
        expectedTenantId: 't1',
        expectedCustomerId: 'c1',
      }),
    ).toBe(true);
    expect(
      customerCanOpenSupersedingQuote({
        newerQuoteId: 'new',
        newerTenantId: 't2',
        newerCustomerId: 'c1',
        newerStatus: 'sent',
        expectedTenantId: 't1',
        expectedCustomerId: 'c1',
      }),
    ).toBe(false);
    expect(
      customerCanOpenSupersedingQuote({
        newerQuoteId: 'new',
        newerTenantId: 't1',
        newerCustomerId: 'c1',
        newerStatus: 'draft',
        expectedTenantId: 't1',
        expectedCustomerId: 'c1',
      }),
    ).toBe(false);
  });
});
