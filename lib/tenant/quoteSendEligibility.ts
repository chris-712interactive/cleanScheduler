import type { Database } from '@/lib/supabase/database.types';

type QuoteStatus = Database['public']['Enums']['quote_status'];

export function quoteCanSendDraft(input: {
  status: QuoteStatus | string;
  isLocked: boolean;
  supersededByQuoteId?: string | null;
}): boolean {
  return input.status === 'draft' && !input.isLocked && !input.supersededByQuoteId;
}

/** Pending means the customer-facing sent status. Version number is not part of this check. */
export function quoteCanResend(input: {
  status: QuoteStatus | string;
  isLocked: boolean;
  supersededByQuoteId?: string | null;
}): boolean {
  return input.status === 'sent' && !input.isLocked && !input.supersededByQuoteId;
}

export function quoteSendDraftDeniedMessage(input: {
  status: QuoteStatus | string;
  isLocked: boolean;
  supersededByQuoteId?: string | null;
}): string | null {
  if (input.supersededByQuoteId) {
    return 'This quote was replaced by a newer version and cannot be sent.';
  }
  if (input.isLocked || input.status === 'accepted') {
    return 'This quote was accepted and cannot be sent again from here.';
  }
  if (input.status === 'expired') {
    return 'This quote has expired and cannot be sent.';
  }
  if (input.status === 'declined') {
    return 'This quote was declined and cannot be sent from draft.';
  }
  if (input.status === 'sent') {
    return 'This quote is already sent. Use Resend quote to notify the customer again.';
  }
  if (input.status !== 'draft') {
    return 'Only a draft quote can be sent with Send to customer.';
  }
  return null;
}

export function quoteResendDeniedMessage(input: {
  status: QuoteStatus | string;
  isLocked: boolean;
  supersededByQuoteId?: string | null;
}): string | null {
  if (input.supersededByQuoteId) {
    return 'This quote was replaced by a newer version and cannot be resent.';
  }
  if (input.isLocked || input.status === 'accepted') {
    return 'Accepted quotes cannot be resent.';
  }
  if (input.status === 'draft') {
    return 'This quote is still a draft. Use Send to customer first.';
  }
  if (input.status === 'declined') {
    return 'Declined quotes cannot be resent.';
  }
  if (input.status === 'expired') {
    return 'Expired quotes cannot be resent.';
  }
  if (input.status !== 'sent') {
    return 'Only a sent quote can be resent.';
  }
  return null;
}
