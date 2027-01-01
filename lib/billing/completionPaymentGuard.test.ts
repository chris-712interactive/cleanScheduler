import { describe, expect, it } from 'vitest';
import {
  cappedCompletionPaymentCents,
  completionPaymentAlreadyRecorded,
  isJobCompletionPaymentNote,
} from '@/lib/billing/completionPaymentGuard';

describe('completion payment guard', () => {
  it('treats a quote-accept prepay as not a completion payment', () => {
    expect(isJobCompletionPaymentNote('Paid when the quote was accepted')).toBe(false);
    expect(completionPaymentAlreadyRecorded([{ notes: 'Paid when the quote was accepted' }])).toBe(
      false,
    );
  });

  it('skips only a payment an earlier completion already recorded', () => {
    expect(isJobCompletionPaymentNote('Collected at job completion')).toBe(true);
    expect(
      completionPaymentAlreadyRecorded([
        { notes: 'Paid when the quote was accepted' },
        { notes: 'Cash (collected at job completion)' },
      ]),
    ).toBe(true);
  });

  it('records the remaining balance after a partial prepayment', () => {
    const invoiceCents = 20000;
    const prepaidCents = 5000;
    const remaining = invoiceCents - prepaidCents;
    expect(cappedCompletionPaymentCents(20000, remaining)).toBe(15000);
    expect(cappedCompletionPaymentCents(8000, remaining)).toBe(8000);
  });
});
