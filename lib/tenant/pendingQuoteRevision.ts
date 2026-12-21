import type { Database } from '@/lib/supabase/database.types';

type QuoteStatus = Database['public']['Enums']['quote_status'];

export const SUPERSEDED_QUOTE_RESPONSE_ERROR =
  'This quote was replaced by a newer version. Use the updated quote your provider sent you.';

export const SUPERSEDED_QUOTE_EDIT_ERROR =
  'This quote was replaced by a newer version. Open the latest version from version history.';

export const PENDING_QUOTE_VERSION_REASON = 'Updated after the quote was sent';

/** Editing a pending (sent) quote writes a new row. Drafts stay on the same version. */
export function pendingQuoteEditCreatesVersion(status: QuoteStatus | string): boolean {
  return status === 'sent';
}

export function nextQuoteVersionNumber(
  currentVersion: number,
  topVersion: number | null | undefined,
): number {
  const current = Number.isFinite(currentVersion) && currentVersion > 0 ? currentVersion : 1;
  const top =
    typeof topVersion === 'number' && Number.isFinite(topVersion) && topVersion > 0
      ? topVersion
      : current;
  return Math.max(current, top) + 1;
}

export function quoteIsSuperseded(supersededByQuoteId: string | null | undefined): boolean {
  return Boolean(supersededByQuoteId);
}

export function supersededQuoteEditDenied(
  supersededByQuoteId: string | null | undefined,
): string | null {
  return quoteIsSuperseded(supersededByQuoteId) ? SUPERSEDED_QUOTE_EDIT_ERROR : null;
}

export function customerQuoteResponseDenied(input: {
  status: QuoteStatus | string;
  isLocked: boolean;
  supersededByQuoteId?: string | null;
}): string | null {
  if (quoteIsSuperseded(input.supersededByQuoteId)) {
    return SUPERSEDED_QUOTE_RESPONSE_ERROR;
  }
  if (input.status !== 'sent') {
    return 'This quote is not open for a response right now.';
  }
  if (input.isLocked) {
    return 'This quote is no longer open for changes.';
  }
  return null;
}

/**
 * Paying an invoice tied to a quote is blocked when that quote was replaced
 * before the customer accepted it. An accepted quote that was later amended
 * still has a payable invoice.
 */
export function supersededQuotePaymentDenied(input: {
  quoteStatus: QuoteStatus | string | null | undefined;
  supersededByQuoteId?: string | null;
}): string | null {
  if (!quoteIsSuperseded(input.supersededByQuoteId)) return null;
  if (input.quoteStatus === 'accepted') return null;
  return SUPERSEDED_QUOTE_RESPONSE_ERROR;
}

export function customerCanOpenSupersedingQuote(input: {
  newerQuoteId: string | null | undefined;
  newerTenantId: string | null | undefined;
  newerCustomerId: string | null | undefined;
  newerStatus: QuoteStatus | string | null | undefined;
  expectedTenantId: string;
  expectedCustomerId: string;
}): boolean {
  if (!input.newerQuoteId) return false;
  if (input.newerTenantId !== input.expectedTenantId) return false;
  if (input.newerCustomerId !== input.expectedCustomerId) return false;
  if (!input.newerStatus || input.newerStatus === 'draft') return false;
  return true;
}
