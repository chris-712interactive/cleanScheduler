import { describe, expect, it } from 'vitest';
import {
  customerCanOpenSupersedingQuote,
  customerQuoteResponseDenied,
  customerQuoteVersionsForViewer,
  nextQuoteVersionNumber,
  pendingQuoteEditCreatesVersion,
  pendingQuoteRevisionNotifyNotice,
  QUOTE_REVISION_NOTIFY_NOTICE,
  SUPERSEDED_QUOTE_RESPONSE_ERROR,
  supersededQuoteEditDenied,
  supersededQuotePaymentDenied,
} from './pendingQuoteRevision';

describe('pending quote revision', () => {
  it('creates a new version only when a pending sent quote stays sent', () => {
    expect(pendingQuoteEditCreatesVersion('sent', 'sent')).toBe(true);
    expect(pendingQuoteEditCreatesVersion('sent', 'draft')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('sent', 'declined')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('sent', 'expired')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('draft', 'sent')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('draft', 'draft')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('accepted', 'sent')).toBe(false);
  });

  it('surfaces a revision notify warning when resend delivery fails', () => {
    expect(pendingQuoteRevisionNotifyNotice({ ok: true })).toBeUndefined();
    expect(
      pendingQuoteRevisionNotifyNotice({
        ok: false,
        error: 'The quote could not be resent. Check the customer email and phone, then try again.',
      }),
    ).toBe(QUOTE_REVISION_NOTIFY_NOTICE);
  });

  it('hides quote-group versions that belong to a different customer', () => {
    const rows = [
      { id: 'v1', customer_id: 'c1', title: 'Original' },
      { id: 'v2', customer_id: 'c2', title: 'Moved to another customer' },
      { id: 'v3', customer_id: 'c1', title: 'Same customer revision' },
    ];
    expect(customerQuoteVersionsForViewer(rows, 'c1').map((row) => row.id)).toEqual(['v1', 'v3']);
    expect(
      customerQuoteVersionsForViewer(rows, 'c1').some((row) => row.title.includes('Moved')),
    ).toBe(false);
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
