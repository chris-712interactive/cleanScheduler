export const QUICKBOOKS_CLAIM_MS = 10 * 60 * 1000;
export const QUICKBOOKS_MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;

export type QuickBooksLocalType = 'customer' | 'invoice' | 'payment';
export type QuickBooksLinkStatus = 'pending' | 'synced' | 'failed' | 'mismatch';

export type QuickBooksLinkState = {
  tenantId: string;
  localType: QuickBooksLocalType;
  localId: string;
  qboId: string | null;
  syncToken: string | null;
  status: QuickBooksLinkStatus;
  localTotalCents: number | null;
  qboTotalCents: number | null;
  lastError: string | null;
  attemptCount: number;
  nextAttemptAt: string;
  claimedAt: string | null;
};

export type QuickBooksPushOutcome = 'success' | 'failed' | 'mismatch' | 'waiting' | 'skipped';

export type QuickBooksPushResult = {
  outcome: QuickBooksPushOutcome;
  status: QuickBooksLinkStatus;
  qboId: string | null;
  syncToken: string | null;
  qboType: 'Customer' | 'Invoice' | 'Payment' | 'RefundReceipt';
  qboTotalCents: number | null;
  error: string | null;
  action: 'create' | 'update' | 'void' | 'delete' | 'skip' | 'wait';
};

const KEY_PREFIX: Record<QuickBooksLocalType, string> = {
  customer: 'CSC',
  invoice: 'CSI',
  payment: 'CSP',
};

/** Same 20-character key the database trigger stores. QuickBooks DocNumber allows 21. */
export function quickBooksExternalKey(localType: QuickBooksLocalType, localId: string): string {
  const hex = localId.replace(/-/g, '').toLowerCase();
  return `${KEY_PREFIX[localType]}${hex.slice(0, 17)}`;
}

export function backoffDelayMs(attemptCount: number): number {
  const step = Math.min(Math.max(attemptCount, 1), 10);
  return Math.min(QUICKBOOKS_MAX_BACKOFF_MS, 60_000 * 2 ** (step - 1));
}

export function isQuickBooksLinkDue(
  link: Pick<QuickBooksLinkState, 'status' | 'nextAttemptAt' | 'claimedAt'>,
  now: Date,
): boolean {
  if (link.status !== 'pending' && link.status !== 'failed') return false;
  if (Date.parse(link.nextAttemptAt) > now.getTime()) return false;
  if (link.claimedAt && Date.parse(link.claimedAt) > now.getTime() - QUICKBOOKS_CLAIM_MS) {
    return false;
  }
  return true;
}

export function linksForConnection<T extends { tenantId: string }>(
  connectionTenantId: string,
  links: T[],
): T[] {
  return links.filter((link) => link.tenantId === connectionTenantId);
}

export function retryQuickBooksLink<T extends QuickBooksLinkState>(link: T, now: Date): T {
  return {
    ...link,
    status: 'pending',
    nextAttemptAt: now.toISOString(),
    attemptCount: 0,
    claimedAt: null,
    lastError: null,
  };
}

export function centsToAmount(cents: number): number {
  return Math.round(cents) / 100;
}

export function amountToCents(amount: number): number {
  if (!Number.isFinite(amount)) return Number.NaN;
  return Math.round((amount + Number.EPSILON) * 100);
}

export function totalsMatch(expectedCents: number, actualCents: number): boolean {
  return expectedCents === actualCents;
}

/** Keeps the QuickBooks id after a failed update so the next run cannot create a second record. */
export function nextLinkAfterPush(
  prev: QuickBooksLinkState,
  result: QuickBooksPushResult,
  now: Date,
): QuickBooksLinkState {
  const qboId = result.qboId ?? prev.qboId;
  const syncToken = result.syncToken ?? prev.syncToken;
  if (result.outcome === 'success') {
    return {
      ...prev,
      qboId,
      syncToken,
      status: 'synced',
      qboTotalCents: result.qboTotalCents,
      lastError: null,
      claimedAt: null,
    };
  }
  if (result.outcome === 'mismatch') {
    return {
      ...prev,
      qboId,
      syncToken,
      status: 'mismatch',
      qboTotalCents: result.qboTotalCents,
      lastError: result.error,
      claimedAt: null,
    };
  }
  if (result.outcome === 'skipped') {
    return {
      ...prev,
      qboId,
      syncToken,
      status: 'pending',
      claimedAt: null,
      nextAttemptAt: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      lastError: result.error,
    };
  }
  const attemptCount = prev.attemptCount + 1;
  return {
    ...prev,
    qboId,
    syncToken,
    status: result.outcome === 'waiting' ? 'pending' : 'failed',
    qboTotalCents: result.qboTotalCents ?? prev.qboTotalCents,
    lastError: result.error,
    attemptCount,
    claimedAt: null,
    nextAttemptAt: new Date(now.getTime() + backoffDelayMs(attemptCount)).toISOString(),
  };
}
