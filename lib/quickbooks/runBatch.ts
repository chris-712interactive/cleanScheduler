import type { QuickBooksEnvironment } from '@/lib/quickbooks/config';
import {
  linksForConnection,
  nextLinkAfterPush,
  type QuickBooksLinkState,
  type QuickBooksPushResult,
} from '@/lib/quickbooks/policy';
import { pushQuickBooksRecord, type QuickBooksSnapshot } from '@/lib/quickbooks/pushRecord';
import type { QuickBooksTaxMapping } from '@/lib/quickbooks/taxCodes';

const TYPE_ORDER = { customer: 0, invoice: 1, payment: 2 } as const;

/** Shown on an invoice or payment when its customer (or invoice) failed in this same run. */
export function quickBooksDependencyFailure(kind: 'Customer' | 'Invoice', reason: string): string {
  return `${kind} could not be synced to QuickBooks: ${reason}`.slice(0, 500);
}

export type QuickBooksBatchRecord = QuickBooksSnapshot & {
  id: string;
  status: QuickBooksLinkState['status'];
  attemptCount: number;
  nextAttemptAt: string;
  claimedAt: string | null;
  qboTotalCents: number | null;
  lastError: string | null;
  customerLocalId: string | null;
  invoiceLocalId: string | null;
};

function dependencyFailureResult(
  record: QuickBooksBatchRecord,
  error: string,
): QuickBooksPushResult {
  const qboType =
    record.localType === 'customer'
      ? 'Customer'
      : record.localType === 'invoice'
        ? 'Invoice'
        : record.qboType;
  return {
    outcome: 'failed',
    status: 'failed',
    qboId: record.qboId,
    syncToken: record.syncToken,
    qboType,
    qboTotalCents: null,
    error,
    action: 'wait',
  };
}

export type QuickBooksBatchOutcome = {
  id: string;
  tenantId: string;
  localType: QuickBooksSnapshot['localType'];
  localId: string;
  result: QuickBooksPushResult;
  next: QuickBooksLinkState;
};

export async function runQuickBooksBatch(input: {
  connectionTenantId: string;
  environment: QuickBooksEnvironment;
  realmId: string;
  accessToken: string;
  incomeItemId: string | null;
  incomeItemName: string | null;
  taxMapping?: QuickBooksTaxMapping | null;
  records: QuickBooksBatchRecord[];
  now: Date;
  fetchImpl?: typeof fetch;
  /** Record id → error when a dependency row could not be loaded for this run. */
  blocked?: ReadonlyMap<string, string>;
}): Promise<QuickBooksBatchOutcome[]> {
  const records = linksForConnection(input.connectionTenantId, input.records).sort(
    (a, b) => TYPE_ORDER[a.localType] - TYPE_ORDER[b.localType],
  );
  const outcomes: QuickBooksBatchOutcome[] = [];
  const syncedCustomers = new Map<string, string>();
  const syncedInvoices = new Map<string, string>();
  const customerFailures = new Map<string, string>();
  const invoiceFailures = new Map<string, string>();

  for (const record of records) {
    const snapshot: QuickBooksSnapshot = {
      ...record,
      customerQboId:
        record.customerQboId ??
        (record.customerLocalId ? (syncedCustomers.get(record.customerLocalId) ?? null) : null),
      invoiceQboId:
        record.invoiceQboId ??
        (record.invoiceLocalId ? (syncedInvoices.get(record.invoiceLocalId) ?? null) : null),
    };
    const blocked = input.blocked?.get(record.id);
    const customerFailure = record.customerLocalId
      ? customerFailures.get(record.customerLocalId)
      : undefined;
    const invoiceFailure = record.invoiceLocalId
      ? invoiceFailures.get(record.invoiceLocalId)
      : undefined;
    let result: QuickBooksPushResult;
    if (blocked) {
      result = dependencyFailureResult(record, blocked);
    } else if (record.localType !== 'customer' && !snapshot.customerQboId && customerFailure) {
      result = dependencyFailureResult(
        record,
        quickBooksDependencyFailure('Customer', customerFailure),
      );
    } else if (
      record.localType === 'payment' &&
      !snapshot.invoiceQboId &&
      (snapshot.localTotalCents ?? 0) >= 0 &&
      invoiceFailure
    ) {
      result = dependencyFailureResult(
        record,
        quickBooksDependencyFailure('Invoice', invoiceFailure),
      );
    } else {
      result = await pushQuickBooksRecord({
        connectionTenantId: input.connectionTenantId,
        environment: input.environment,
        realmId: input.realmId,
        accessToken: input.accessToken,
        incomeItemId: input.incomeItemId,
        incomeItemName: input.incomeItemName,
        taxMapping: input.taxMapping,
        snapshot,
        fetchImpl: input.fetchImpl,
      });
    }
    if (result.qboId && result.outcome === 'success') {
      if (record.localType === 'customer') syncedCustomers.set(record.localId, result.qboId);
      if (record.localType === 'invoice') syncedInvoices.set(record.localId, result.qboId);
    } else if (result.outcome === 'failed' || result.outcome === 'mismatch') {
      const reason = result.error ?? 'QuickBooks sync failed.';
      if (record.localType === 'customer') customerFailures.set(record.localId, reason);
      if (record.localType === 'invoice') invoiceFailures.set(record.localId, reason);
    }
    const prev: QuickBooksLinkState = {
      tenantId: record.tenantId,
      localType: record.localType,
      localId: record.localId,
      qboId: record.qboId,
      syncToken: record.syncToken,
      status: record.status,
      localTotalCents: record.localTotalCents,
      qboTotalCents: record.qboTotalCents,
      lastError: record.lastError,
      attemptCount: record.attemptCount,
      nextAttemptAt: record.nextAttemptAt,
      claimedAt: record.claimedAt,
    };
    outcomes.push({
      id: record.id,
      tenantId: record.tenantId,
      localType: record.localType,
      localId: record.localId,
      result,
      next: nextLinkAfterPush(prev, result, input.now),
    });
  }
  return outcomes;
}
