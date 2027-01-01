import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

/** PostgREST max_rows. Page by id so a workspace larger than one page is fully scanned. */
export const OUTSTANDING_INVOICE_PAGE_SIZE = 1000;

/** Keep `.in()` filters short enough for one request URL. */
export const REPORT_ID_CHUNK_SIZE = 200;

type InvoiceBalanceRow = {
  amount_cents: number;
  amount_paid_cents: number;
  status: string;
  due_date: string | null;
};

type OutstandingInvoiceSummaryRow = InvoiceBalanceRow & { id: string };

export function invoiceRemainingCents(row: {
  amount_cents: number;
  amount_paid_cents: number;
}): number {
  return Math.max(0, row.amount_cents - row.amount_paid_cents);
}

export function sumOutstandingInvoiceBalances(rows: InvoiceBalanceRow[]): {
  totalCents: number;
  invoiceCount: number;
  pastDueCount: number;
} {
  const now = Date.now();
  let totalCents = 0;
  let invoiceCount = 0;
  let pastDueCount = 0;

  for (const row of rows) {
    if (row.status === 'void') continue;
    const remaining = invoiceRemainingCents(row);
    if (remaining <= 0) continue;

    totalCents += remaining;
    invoiceCount += 1;

    if (row.due_date && new Date(row.due_date).getTime() < now) {
      pastDueCount += 1;
    }
  }

  return { totalCents, invoiceCount, pastDueCount };
}

export async function loadPagedTenantInvoiceRows<T extends { id: string }>(
  fetchPage: (
    afterId: string | null,
  ) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let afterId: string | null = null;
  for (;;) {
    const { data, error } = await fetchPage(afterId);
    if (error) {
      const thrown = new Error(error.message) as Error & { code?: string };
      thrown.code = error.code;
      throw thrown;
    }
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0) break;
    afterId = page[page.length - 1]!.id;
    if (page.length < OUTSTANDING_INVOICE_PAGE_SIZE) break;
  }
  return rows;
}

export async function loadPagedRowsForIdChunks<T extends { id: string }>(
  ids: string[],
  fetchPage: (
    chunk: string[],
    afterId: string | null,
  ) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += REPORT_ID_CHUNK_SIZE) {
    const chunk = ids.slice(index, index + REPORT_ID_CHUNK_SIZE);
    rows.push(...(await loadPagedTenantInvoiceRows((afterId) => fetchPage(chunk, afterId))));
  }
  return rows;
}

export async function getTenantOutstandingInvoicesSummary(
  db: SupabaseClient<Database>,
  tenantId: string,
): Promise<{ totalCents: number; invoiceCount: number; pastDueCount: number }> {
  const data = await loadPagedTenantInvoiceRows<OutstandingInvoiceSummaryRow>((afterId) => {
    let query = db
      .from('tenant_invoices')
      .select('id, amount_cents, amount_paid_cents, status, due_date')
      .eq('tenant_id', tenantId)
      .neq('status', 'void')
      .order('id', { ascending: true })
      .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });

  return sumOutstandingInvoiceBalances(data);
}
