import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { effectiveLineSubtotalCents } from '@/lib/tenant/quoteTotals';
import type { ReportSummaryLine } from '@/lib/reports/types';
import { formatUsdFromCents } from '@/lib/format/money';
import {
  loadPagedTenantInvoiceRows,
  OUTSTANDING_INVOICE_PAGE_SIZE,
} from '@/lib/billing/outstandingInvoices';
import type { QuoteLineDiscountKind } from '@/lib/tenant/quoteTotals';

export interface RevenueByServiceRow {
  serviceLabel: string;
  lineCount: number;
  totalCents: number;
}

export interface RevenueByServiceResult {
  rows: RevenueByServiceRow[];
  summary: ReportSummaryLine[];
}

function normalizeServiceLabel(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : 'Unlabeled service';
}

export async function runRevenueByServiceReport(
  db: SupabaseClient<Database>,
  tenantId: string,
  fromIso: string | null,
  toIso: string | null,
): Promise<RevenueByServiceResult> {
  const quotes = await loadPagedTenantInvoiceRows<{ id: string }>((afterId) => {
    let query = db
      .from('tenant_quotes')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('status', 'accepted')
      .is('superseded_by_quote_id', null)
      .order('id', { ascending: true })
      .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
    if (fromIso) query = query.gte('accepted_at', fromIso);
    if (toIso) query = query.lte('accepted_at', toIso);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  if (!quotes.length) {
    return {
      rows: [],
      summary: [
        { label: 'Accepted value', value: '$0.00' },
        { label: 'Note', value: 'Based on accepted quote line items' },
      ],
    };
  }

  const quoteIds = new Set(quotes.map((q) => q.id));
  const lines = (
    await loadPagedTenantInvoiceRows<{
      id: string;
      quote_id: string;
      service_label: string;
      amount_cents: number;
      line_discount_kind: QuoteLineDiscountKind;
      line_discount_value: number;
    }>((afterId) => {
      let query = db
        .from('tenant_quote_line_items')
        .select(
          'id, quote_id, service_label, amount_cents, line_discount_kind, line_discount_value',
        )
        .eq('tenant_id', tenantId)
        .order('id', { ascending: true })
        .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    })
  ).filter((line) => quoteIds.has(line.quote_id));

  const map = new Map<string, { count: number; cents: number }>();

  for (const line of lines) {
    const key = normalizeServiceLabel(line.service_label);
    const cents = effectiveLineSubtotalCents({
      amount_cents: line.amount_cents,
      line_discount_kind: line.line_discount_kind,
      line_discount_value: line.line_discount_value,
    });
    const prev = map.get(key) ?? { count: 0, cents: 0 };
    prev.count += 1;
    prev.cents += cents;
    map.set(key, prev);
  }

  const rows: RevenueByServiceRow[] = [...map.entries()]
    .map(([serviceLabel, v]) => ({
      serviceLabel,
      lineCount: v.count,
      totalCents: v.cents,
    }))
    .sort((a, b) => b.totalCents - a.totalCents);

  const total = rows.reduce((s, r) => s + r.totalCents, 0);

  return {
    rows,
    summary: [
      { label: 'Accepted value', value: formatUsdFromCents(total) },
      { label: 'Service lines', value: String(lines.length) },
      { label: 'Unique services', value: String(rows.length) },
    ],
  };
}
