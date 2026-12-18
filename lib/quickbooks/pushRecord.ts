import { intuitAccountingRequest, parseIntuitFault } from '@/lib/quickbooks/http';
import {
  amountToCents,
  centsToAmount,
  totalsMatch,
  type QuickBooksLocalType,
  type QuickBooksPushResult,
} from '@/lib/quickbooks/policy';
import type { QuickBooksEnvironment } from '@/lib/quickbooks/config';
import { planQuickBooksInvoiceTax, type QuickBooksTaxMapping } from '@/lib/quickbooks/taxCodes';

export type QuickBooksSnapshot = {
  tenantId: string;
  localType: QuickBooksLocalType;
  localId: string;
  externalKey: string;
  qboId: string | null;
  syncToken: string | null;
  qboType: 'Customer' | 'Invoice' | 'Payment' | 'RefundReceipt';
  localTotalCents: number | null;
  /** Sales tax included in localTotalCents. Zero keeps the full amount on one line. */
  taxCents?: number;
  invoiceStatus: 'draft' | 'open' | 'paid' | 'void' | null;
  bounced: boolean;
  displayName: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  customerQboId: string | null;
  invoiceQboId: string | null;
};

type RemoteRecord = {
  id: string;
  syncToken: string;
  totalCents: number | null;
};

type FetchLike = typeof fetch;

const ENTITY_KEY = {
  Customer: 'Customer',
  Invoice: 'Invoice',
  Payment: 'Payment',
  RefundReceipt: 'RefundReceipt',
} as const;

function entityPath(qboType: QuickBooksSnapshot['qboType']): string {
  return qboType === 'RefundReceipt' ? 'refundreceipt' : qboType.toLowerCase();
}

export function quickBooksDisplayName(name: string, externalKey: string): string {
  const clean =
    name
      .replace(/[\r\n\t']/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Customer';
  const suffix = ` (${externalKey})`;
  return `${clean.slice(0, 500 - suffix.length)}${suffix}`;
}

function queryLiteral(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function readEntity(json: unknown, qboType: QuickBooksSnapshot['qboType']): RemoteRecord | null {
  const key = ENTITY_KEY[qboType];
  const direct = (json as Record<string, unknown> | null)?.[key];
  const fromQuery = (json as { QueryResponse?: Record<string, unknown> } | null)?.QueryResponse?.[
    key
  ];
  const raw = direct ?? (Array.isArray(fromQuery) ? fromQuery[0] : fromQuery);
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as { Id?: unknown; SyncToken?: unknown; TotalAmt?: unknown };
  if (typeof row.Id !== 'string' && typeof row.Id !== 'number') return null;
  return {
    id: String(row.Id),
    syncToken: row.SyncToken == null ? '0' : String(row.SyncToken),
    totalCents: typeof row.TotalAmt === 'number' ? amountToCents(row.TotalAmt) : null,
  };
}

function expectedCents(snapshot: QuickBooksSnapshot): number | null {
  if (snapshot.localType === 'customer') return null;
  if (snapshot.localType === 'invoice' && snapshot.invoiceStatus === 'void') return 0;
  if (snapshot.bounced) return 0;
  if (snapshot.localTotalCents == null) return null;
  return Math.abs(snapshot.localTotalCents);
}

function targetType(snapshot: QuickBooksSnapshot): QuickBooksSnapshot['qboType'] {
  if (snapshot.localType === 'customer') return 'Customer';
  if (snapshot.localType === 'invoice') return 'Invoice';
  if ((snapshot.localTotalCents ?? 0) < 0 && !snapshot.qboId) return 'RefundReceipt';
  return snapshot.qboType === 'RefundReceipt' ? 'RefundReceipt' : 'Payment';
}

function salesLine(
  amount: number,
  itemId: string,
  itemName: string,
  taxCodeId: string | null = null,
) {
  return {
    Amount: amount,
    DetailType: 'SalesItemLineDetail',
    Description: itemName || 'Cleaning services',
    SalesItemLineDetail: {
      ItemRef: { value: itemId, name: itemName || 'Cleaning services' },
      Qty: 1,
      UnitPrice: amount,
      ...(taxCodeId ? { TaxCodeRef: { value: taxCodeId } } : {}),
    },
  };
}

function result(
  partial: Omit<QuickBooksPushResult, 'qboType'> & { qboType: QuickBooksPushResult['qboType'] },
): QuickBooksPushResult {
  return partial;
}

export async function pushQuickBooksRecord(input: {
  connectionTenantId: string;
  environment: QuickBooksEnvironment;
  realmId: string;
  accessToken: string;
  incomeItemId: string | null;
  incomeItemName: string | null;
  /** Null keeps the pre-tax-code invoice body: one line for the full total. */
  taxMapping?: QuickBooksTaxMapping | null;
  snapshot: QuickBooksSnapshot;
  fetchImpl?: FetchLike;
}): Promise<QuickBooksPushResult> {
  const snapshot = input.snapshot;
  const qboType = targetType(snapshot);
  if (input.connectionTenantId !== snapshot.tenantId) {
    throw new Error('QuickBooks sync tenant mismatch');
  }
  if (snapshot.localType === 'invoice' && snapshot.invoiceStatus === 'draft' && !snapshot.qboId) {
    return result({
      outcome: 'skipped',
      status: 'pending',
      qboId: null,
      syncToken: snapshot.syncToken,
      qboType,
      qboTotalCents: null,
      error: 'Draft invoices stay in cleanScheduler until they are opened.',
      action: 'skip',
    });
  }
  if (snapshot.localType !== 'customer' && !input.incomeItemId) {
    return result({
      outcome: 'failed',
      status: 'failed',
      qboId: snapshot.qboId,
      syncToken: snapshot.syncToken,
      qboType,
      qboTotalCents: null,
      error: 'Choose a Cleaning services item before invoices can sync.',
      action: 'skip',
    });
  }
  if (snapshot.localType !== 'customer' && !snapshot.customerQboId) {
    return result({
      outcome: 'waiting',
      status: 'pending',
      qboId: snapshot.qboId,
      syncToken: snapshot.syncToken,
      qboType,
      qboTotalCents: null,
      error: 'Customer is not in QuickBooks yet.',
      action: 'wait',
    });
  }
  if (
    snapshot.localType === 'payment' &&
    !snapshot.invoiceQboId &&
    (snapshot.localTotalCents ?? 0) >= 0
  ) {
    return result({
      outcome: 'waiting',
      status: 'pending',
      qboId: snapshot.qboId,
      syncToken: snapshot.syncToken,
      qboType,
      qboTotalCents: null,
      error: 'Invoice is not in QuickBooks yet.',
      action: 'wait',
    });
  }

  const call = (method: 'GET' | 'POST', path: string, body?: unknown, operation?: string) =>
    intuitAccountingRequest({
      environment: input.environment,
      realmId: input.realmId,
      accessToken: input.accessToken,
      method,
      path,
      body,
      operation: operation ?? `${method} ${path.split('?')[0]}`,
      fetchImpl: input.fetchImpl,
    });

  async function findByKey(): Promise<RemoteRecord | null> {
    const key = queryLiteral(snapshot.externalKey);
    const query =
      qboType === 'Customer'
        ? `select Id, SyncToken from Customer where DisplayName = ${queryLiteral(quickBooksDisplayName(snapshot.displayName, snapshot.externalKey))}`
        : qboType === 'Payment'
          ? `select Id, SyncToken, TotalAmt from Payment where PaymentRefNum = ${key}`
          : `select Id, SyncToken, TotalAmt from ${qboType} where DocNumber = ${key}`;
    const response = await call(
      'GET',
      `query?query=${encodeURIComponent(query)}`,
      undefined,
      'query',
    );
    if (response.status >= 400) {
      const fault = parseIntuitFault(response.status, response.json);
      throw new Error(fault.message);
    }
    return readEntity(response.json, qboType);
  }

  async function readById(id: string): Promise<RemoteRecord | null> {
    const response = await call(
      'GET',
      `${entityPath(qboType)}/${encodeURIComponent(id)}`,
      undefined,
      'read',
    );
    if (response.status === 404) return null;
    if (response.status >= 400) {
      throw new Error(parseIntuitFault(response.status, response.json).message);
    }
    return readEntity(response.json, qboType);
  }

  const amount = centsToAmount(expectedCents(snapshot) ?? 0);
  const itemId = input.incomeItemId ?? '';
  const itemName = input.incomeItemName?.trim() || 'Cleaning services';
  const displayName = quickBooksDisplayName(snapshot.displayName, snapshot.externalKey);
  const invoiceTax =
    input.taxMapping && snapshot.localType === 'invoice' && snapshot.invoiceStatus !== 'void'
      ? planQuickBooksInvoiceTax({
          totalCents: expectedCents(snapshot) ?? 0,
          taxCents: snapshot.taxCents ?? 0,
          mapping: input.taxMapping,
        })
      : null;
  if (invoiceTax && !invoiceTax.ok) {
    return result({
      outcome: 'failed',
      status: 'failed',
      qboId: snapshot.qboId,
      syncToken: snapshot.syncToken,
      qboType,
      qboTotalCents: null,
      error: invoiceTax.error,
      action: 'skip',
    });
  }
  const invoicePlan = invoiceTax && invoiceTax.ok ? invoiceTax.plan : null;

  function createBody(): unknown {
    if (qboType === 'Customer') {
      return {
        DisplayName: displayName,
        ...(snapshot.companyName ? { CompanyName: snapshot.companyName.slice(0, 100) } : {}),
        ...(snapshot.email ? { PrimaryEmailAddr: { Address: snapshot.email } } : {}),
        ...(snapshot.phone ? { PrimaryPhone: { FreeFormNumber: snapshot.phone } } : {}),
        Notes: `cleanScheduler customer ${snapshot.localId}`,
      };
    }
    if (qboType === 'Invoice') {
      const lineAmount = invoicePlan ? centsToAmount(invoicePlan.lineCents) : amount;
      const taxCodeId = invoicePlan?.taxCodeId ?? null;
      return {
        DocNumber: snapshot.externalKey,
        CustomerRef: { value: snapshot.customerQboId },
        PrivateNote: invoicePlan?.totalTaxCents
          ? 'cleanScheduler invoice. Sales tax uses the QuickBooks tax code chosen in Settings.'
          : invoicePlan
            ? 'cleanScheduler invoice.'
            : 'cleanScheduler invoice. Tax codes are not mapped; this line is the invoice total.',
        ...(invoicePlan?.totalTaxCents && taxCodeId
          ? {
              TxnTaxDetail: {
                TotalTax: centsToAmount(invoicePlan.totalTaxCents),
                TxnTaxCodeRef: { value: taxCodeId },
              },
            }
          : {}),
        Line: [salesLine(lineAmount, itemId, itemName, taxCodeId)],
      };
    }
    if (qboType === 'RefundReceipt') {
      return {
        DocNumber: snapshot.externalKey,
        CustomerRef: { value: snapshot.customerQboId },
        PrivateNote: 'cleanScheduler refund. Tax codes are not mapped.',
        Line: [salesLine(amount, itemId, itemName)],
      };
    }
    return {
      PaymentRefNum: snapshot.externalKey,
      CustomerRef: { value: snapshot.customerQboId },
      TotalAmt: amount,
      Line: [
        {
          Amount: amount,
          LinkedTxn: [{ TxnId: snapshot.invoiceQboId, TxnType: 'Invoice' }],
        },
      ],
    };
  }

  function updateBody(remote: RemoteRecord): unknown {
    if (qboType === 'Customer') {
      return {
        Id: remote.id,
        SyncToken: remote.syncToken,
        sparse: true,
        DisplayName: displayName,
        ...(snapshot.companyName ? { CompanyName: snapshot.companyName.slice(0, 100) } : {}),
        ...(snapshot.email ? { PrimaryEmailAddr: { Address: snapshot.email } } : {}),
        ...(snapshot.phone ? { PrimaryPhone: { FreeFormNumber: snapshot.phone } } : {}),
      };
    }
    const created = createBody() as Record<string, unknown>;
    return { ...created, Id: remote.id, SyncToken: remote.syncToken, sparse: true };
  }

  const shouldClear =
    (snapshot.localType === 'invoice' && snapshot.invoiceStatus === 'void') ||
    (snapshot.localType === 'payment' && snapshot.bounced);

  let learnedId = snapshot.qboId;
  let learnedToken = snapshot.syncToken;
  const remember = (remote: RemoteRecord | null) => {
    if (!remote) return;
    learnedId = remote.id;
    learnedToken = remote.syncToken;
  };

  try {
    let remote = snapshot.qboId ? await readById(snapshot.qboId) : null;
    if (!remote && snapshot.qboId && shouldClear) {
      return result({
        outcome: 'success',
        status: 'synced',
        qboId: snapshot.qboId,
        syncToken: snapshot.syncToken,
        qboType,
        qboTotalCents: 0,
        error: null,
        action: snapshot.localType === 'invoice' ? 'void' : 'delete',
      });
    }
    if (!remote) remote = await findByKey();
    remember(remote);
    let action: QuickBooksPushResult['action'] = remote ? 'update' : 'create';

    if (!remote) {
      const created = await call('POST', entityPath(qboType), createBody(), 'create');
      if (created.status >= 400) {
        const fault = parseIntuitFault(created.status, created.json);
        if (fault.code === '6140') {
          remote = await findByKey();
        }
        if (!remote) {
          return result({
            outcome: 'failed',
            status: 'failed',
            qboId: snapshot.qboId,
            syncToken: snapshot.syncToken,
            qboType,
            qboTotalCents: null,
            error: fault.message,
            action: 'create',
          });
        }
        action = 'update';
      } else {
        remote = readEntity(created.json, qboType);
        remember(remote);
        action = 'create';
      }
    }
    remember(remote);

    if (!remote) {
      return result({
        outcome: 'failed',
        status: 'failed',
        qboId: snapshot.qboId,
        syncToken: snapshot.syncToken,
        qboType,
        qboTotalCents: null,
        error: 'QuickBooks did not return a record id.',
        action,
      });
    }

    if (shouldClear) {
      const operation = snapshot.localType === 'invoice' ? 'void' : 'delete';
      action = operation;
      const cleared = await call(
        'POST',
        `${entityPath(qboType)}?operation=${operation}`,
        { Id: remote.id, SyncToken: remote.syncToken },
        operation,
      );
      if (cleared.status >= 400 && parseIntuitFault(cleared.status, cleared.json).code === '5010') {
        const fresh = await readById(remote.id);
        if (!fresh) throw new Error('QuickBooks record disappeared during update.');
        const retried = await call(
          'POST',
          `${entityPath(qboType)}?operation=${operation}`,
          { Id: fresh.id, SyncToken: fresh.syncToken },
          operation,
        );
        if (retried.status >= 400) {
          return result({
            outcome: 'failed',
            status: 'failed',
            qboId: fresh.id,
            syncToken: fresh.syncToken,
            qboType,
            qboTotalCents: null,
            error: parseIntuitFault(retried.status, retried.json).message,
            action,
          });
        }
        remote = readEntity(retried.json, qboType) ?? fresh;
        remember(remote);
      } else if (cleared.status >= 400) {
        const fresh = await readById(remote.id);
        if (fresh && fresh.totalCents === 0) {
          remote = fresh;
        } else {
          return result({
            outcome: 'failed',
            status: 'failed',
            qboId: remote.id,
            syncToken: remote.syncToken,
            qboType,
            qboTotalCents: fresh?.totalCents ?? null,
            error: parseIntuitFault(cleared.status, cleared.json).message,
            action,
          });
        }
      } else {
        remote = readEntity(cleared.json, qboType) ?? remote;
        remember(remote);
      }
    } else if (action !== 'create' || snapshot.qboId) {
      let token = remote.syncToken;
      let updated = await call(
        'POST',
        entityPath(qboType),
        updateBody({ ...remote, syncToken: token }),
        'update',
      );
      if (updated.status >= 400 && parseIntuitFault(updated.status, updated.json).code === '5010') {
        const fresh = await readById(remote.id);
        if (!fresh) throw new Error('QuickBooks record disappeared during update.');
        token = fresh.syncToken;
        updated = await call('POST', entityPath(qboType), updateBody(fresh), 'update');
        remote = fresh;
      }
      if (updated.status >= 400) {
        return result({
          outcome: 'failed',
          status: 'failed',
          qboId: remote.id,
          syncToken: token,
          qboType,
          qboTotalCents: null,
          error: parseIntuitFault(updated.status, updated.json).message,
          action: 'update',
        });
      }
      remote = readEntity(updated.json, qboType) ?? remote;
      remember(remote);
      action = 'update';
    }

    const readBack = await readById(remote.id);
    const confirmed = readBack ?? remote;
    const expected = expectedCents(snapshot);
    const actual = shouldClear && !readBack ? 0 : confirmed.totalCents;
    if (expected != null && actual != null && !totalsMatch(expected, actual)) {
      return result({
        outcome: 'mismatch',
        status: 'mismatch',
        qboId: confirmed.id,
        syncToken: confirmed.syncToken,
        qboType,
        qboTotalCents: actual,
        error: `QuickBooks total is ${(actual / 100).toFixed(2)} and cleanScheduler total is ${(expected / 100).toFixed(2)}.`,
        action,
      });
    }
    return result({
      outcome: 'success',
      status: 'synced',
      qboId: confirmed.id,
      syncToken: confirmed.syncToken,
      qboType,
      qboTotalCents: actual,
      error: null,
      action,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'QuickBooks sync failed.';
    return result({
      outcome: 'failed',
      status: 'failed',
      qboId: learnedId,
      syncToken: learnedToken,
      qboType,
      qboTotalCents: null,
      error: message.slice(0, 500),
      action: snapshot.qboId ? 'update' : 'create',
    });
  }
}
