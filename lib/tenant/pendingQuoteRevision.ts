import type { Database } from '@/lib/supabase/database.types';

type QuoteStatus = Database['public']['Enums']['quote_status'];

export const SUPERSEDED_QUOTE_RESPONSE_ERROR =
  'This quote was replaced by a newer version. Use the updated quote your provider sent you.';

export const SUPERSEDED_QUOTE_EDIT_ERROR =
  'This quote was replaced by a newer version. Open the latest version from version history.';

export const PENDING_QUOTE_VERSION_REASON = 'Updated after the quote was sent';

/**
 * Version only when an active pending quote stays pending.
 * Changing Status away from sent updates the same row so the customer is not
 * left with a superseded link and a draft or declined replacement.
 */
export function pendingQuoteEditCreatesVersion(
  priorStatus: QuoteStatus | string,
  nextStatus: QuoteStatus | string,
): boolean {
  return priorStatus === 'sent' && nextStatus === 'sent';
}

export const QUOTE_REVISION_NOTIFY_NOTICE = 'quote-revision-notify';

export const QUOTE_REVISION_NOTIFY_WARNING =
  'The updated quote was saved and replaced the previous version, but the customer could not be notified. Open the new quote and use Resend quote to try again.';

export function pendingQuoteRevisionNotifyNotice(
  delivered: { ok: true } | { ok: false; error?: string },
): string | undefined {
  return delivered.ok ? undefined : QUOTE_REVISION_NOTIFY_NOTICE;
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

export function customerQuoteVersionsForViewer<T extends { customer_id?: string | null }>(
  rows: T[],
  customerId: string,
): T[] {
  return rows.filter((row) => row.customer_id === customerId);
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
