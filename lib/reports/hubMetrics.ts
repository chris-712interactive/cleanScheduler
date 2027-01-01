import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  getTenantOutstandingInvoicesSummary,
  loadPagedTenantInvoiceRows,
  OUTSTANDING_INVOICE_PAGE_SIZE,
} from '@/lib/billing/outstandingInvoices';
import { manualPaymentAuditStage } from '@/lib/billing/manualPaymentAudit';
import { formatUsdFromCents } from '@/lib/format/money';
import {
  collectedPaymentCents,
  importedPaymentSchemaMissing,
} from '@/lib/billing/importedPaymentQuery';

export interface ReportsHubMetrics {
  outstandingTotal: string;
  outstandingBadge: string;
  collected7d: string;
  openChecks: string;
}

function sevenDaysAgoIso(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 6);
  return `${d.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

export async function getReportsHubMetrics(
  db: SupabaseClient<Database>,
  tenantId: string,
): Promise<ReportsHubMetrics> {
  const fromIso = sevenDaysAgoIso();

  const loadPayments = (includeImportedFlag: boolean) =>
    loadPagedTenantInvoiceRows<{
      id: string;
      amount_cents: number;
      is_imported_payment?: boolean | null;
    }>((afterId) => {
      let query = db
        .from('tenant_invoice_payments')
        .select(includeImportedFlag ? 'id, amount_cents, is_imported_payment' : 'id, amount_cents')
        .eq('tenant_id', tenantId)
        .gte('recorded_at', fromIso)
        .order('id', { ascending: true })
        .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query as PromiseLike<{
        data: Array<{
          id: string;
          amount_cents: number;
          is_imported_payment?: boolean | null;
        }> | null;
        error: { message: string; code?: string } | null;
      }>;
    });

  const [ar, paymentRows, checkRows] = await Promise.all([
    getTenantOutstandingInvoicesSummary(db, tenantId),
    loadPayments(true).catch(async (error: unknown) => {
      const message = error instanceof Error ? error.message : '';
      const code =
        error && typeof error === 'object' && 'code' in error
          ? String((error as { code?: string }).code ?? '')
          : undefined;
      if (!importedPaymentSchemaMissing({ code, message })) throw error;
      return loadPayments(false);
    }),
    loadPagedTenantInvoiceRows<{
      id: string;
      received_at: string | null;
      deposited_at: string | null;
    }>((afterId) => {
      let query = db
        .from('tenant_invoice_payments')
        .select('id, received_at, deposited_at')
        .eq('tenant_id', tenantId)
        .eq('method', 'check')
        .eq('recorded_via', 'manual')
        .gte('recorded_at', fromIso)
        .order('id', { ascending: true })
        .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    }),
  ]);
  const collectedCents = collectedPaymentCents(paymentRows);

  let openChecks = 0;
  for (const row of checkRows) {
    if (manualPaymentAuditStage(row) !== 'complete') openChecks += 1;
  }

  const overduePart =
    ar.pastDueCount > 0 ? `${ar.pastDueCount} overdue` : `${ar.invoiceCount} with balance`;

  return {
    outstandingTotal: formatUsdFromCents(ar.totalCents),
    outstandingBadge: overduePart,
    collected7d: formatUsdFromCents(collectedCents),
    openChecks: String(openChecks),
  };
}
