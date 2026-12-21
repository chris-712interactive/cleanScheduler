import { describe, expect, it } from 'vitest';
import {
  quoteCanResend,
  quoteCanSendDraft,
  quoteResendDeniedMessage,
  quoteSendDraftDeniedMessage,
} from '@/lib/tenant/quoteSendEligibility';

describe('quote send and resend eligibility', () => {
  it('allows sending only an unlocked draft that is not superseded', () => {
    expect(quoteCanSendDraft({ status: 'draft', isLocked: false })).toBe(true);
    expect(quoteCanSendDraft({ status: 'sent', isLocked: false })).toBe(false);
    expect(quoteCanSendDraft({ status: 'draft', isLocked: true })).toBe(false);
    expect(
      quoteCanSendDraft({
        status: 'draft',
        isLocked: false,
        supersededByQuoteId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toBe(false);
  });

  it('allows resend only for a pending sent quote', () => {
    expect(quoteCanResend({ status: 'sent', isLocked: false })).toBe(true);
    expect(quoteCanResend({ status: 'draft', isLocked: false })).toBe(false);
    expect(quoteCanResend({ status: 'accepted', isLocked: true })).toBe(false);
    expect(quoteCanResend({ status: 'declined', isLocked: false })).toBe(false);
    expect(quoteCanResend({ status: 'expired', isLocked: false })).toBe(false);
    expect(
      quoteCanResend({
        status: 'sent',
        isLocked: false,
        supersededByQuoteId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toBe(false);
  });

  it('explains why send or resend is blocked', () => {
    expect(quoteSendDraftDeniedMessage({ status: 'sent', isLocked: false })).toMatch(
      /already sent/i,
    );
    expect(quoteResendDeniedMessage({ status: 'draft', isLocked: false })).toMatch(/draft/i);
    expect(quoteResendDeniedMessage({ status: 'accepted', isLocked: true })).toMatch(/accepted/i);
    expect(quoteResendDeniedMessage({ status: 'sent', isLocked: false })).toBeNull();
  });
});
