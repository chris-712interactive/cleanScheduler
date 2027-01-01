import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { computeQuoteTotals } from '@/lib/tenant/quoteTotals';
import type { ReportSummaryLine } from '@/lib/reports/types';
import { formatUsdFromCents } from '@/lib/format/money';
import {
  loadPagedTenantInvoiceRows,
  OUTSTANDING_INVOICE_PAGE_SIZE,
} from '@/lib/billing/outstandingInvoices';
import type {
  QuoteDiscountKind,
  QuoteLineDiscountKind,
  QuoteTaxMode,
} from '@/lib/tenant/quoteTotals';

export interface SalesTaxJurisdictionRow {
  jurisdictionKey: string;
  state: string;
  quoteCount: number;
  taxableCents: number;
  taxCents: number;
}

export interface SalesTaxSummaryResult {
  rows: SalesTaxJurisdictionRow[];
  missingPropertyCount: number;
  summary: ReportSummaryLine[];
}

function jurisdictionKey(state: string | null, postalCode: string | null): string {
  const st = (state ?? '').trim().toUpperCase() || '—';
  const zip = (postalCode ?? '').trim().slice(0, 5);
  return zip ? `${st} ${zip}` : st;
}

export async function runSalesTaxSummaryReport(
  db: SupabaseClient<Database>,
  tenantId: string,
  fromIso: string | null,
  toIso: string | null,
): Promise<SalesTaxSummaryResult> {
  const quotes = await loadPagedTenantInvoiceRows<{
    id: string;
    tax_mode: QuoteTaxMode;
    tax_rate_bps: number;
    quote_discount_kind: QuoteDiscountKind;
    quote_discount_value: number;
    amount_cents: number;
    property_id: string | null;
    tenant_customer_properties: { state: string | null; postal_code: string | null } | null;
  }>((afterId) => {
    let query = db
      .from('tenant_quotes')
      .select(
        `
      id,
      tax_mode,
      tax_rate_bps,
      quote_discount_kind,
      quote_discount_value,
      amount_cents,
      property_id,
      tenant_customer_properties (
        state,
        postal_code
      )
    `,
      )
      .eq('tenant_id', tenantId)
      .eq('status', 'accepted')
      .is('superseded_by_quote_id', null)
      .order('id', { ascending: true })
      .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
    if (fromIso) query = query.gte('accepted_at', fromIso);
    if (toIso) query = query.lte('accepted_at', toIso);
    if (afterId) query = query.gt('id', afterId);
    return query as PromiseLike<{
      data: Array<{
        id: string;
        tax_mode: QuoteTaxMode;
        tax_rate_bps: number;
        quote_discount_kind: QuoteDiscountKind;
        quote_discount_value: number;
        amount_cents: number;
        property_id: string | null;
        tenant_customer_properties: { state: string | null; postal_code: string | null } | null;
      }> | null;
      error: { message: string } | null;
    }>;
  });
  if (!quotes.length) {
    return {
      rows: [],
      missingPropertyCount: 0,
      summary: [
        { label: 'Tax collected (est.)', value: '$0.00' },
        { label: 'Note', value: 'Based on accepted quote tax settings' },
      ],
    };
  }

  const quoteIds = new Set(quotes.map((q) => q.id));
  const lines = (
    await loadPagedTenantInvoiceRows<{
      id: string;
      quote_id: string;
      amount_cents: number;
      line_discount_kind: QuoteLineDiscountKind;
      line_discount_value: number;
    }>((afterId) => {
      let query = db
        .from('tenant_quote_line_items')
        .select('id, quote_id, amount_cents, line_discount_kind, line_discount_value')
        .eq('tenant_id', tenantId)
        .order('id', { ascending: true })
        .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    })
  ).filter((line) => quoteIds.has(line.quote_id));

  const linesByQuote = new Map<string, typeof lines>();
  for (const line of lines ?? []) {
    const list = linesByQuote.get(line.quote_id) ?? [];
    list.push(line);
    linesByQuote.set(line.quote_id, list);
  }

  const map = new Map<string, SalesTaxJurisdictionRow>();
  let missingPropertyCount = 0;
  let totalTax = 0;

  for (const quote of quotes) {
    const property = quote.tenant_customer_properties;
    if (!property?.state) {
      missingPropertyCount += 1;
    }

    const key = jurisdictionKey(property?.state ?? null, property?.postal_code ?? null);
    const quoteLines = linesByQuote.get(quote.id) ?? [];
    const totals = computeQuoteTotals({
      lines: quoteLines,
      header_subtotal_cents: quoteLines.length === 0 ? quote.amount_cents : null,
      tax_mode: quote.tax_mode,
      tax_rate_bps: quote.tax_rate_bps,
      quote_discount_kind: quote.quote_discount_kind,
      quote_discount_value: quote.quote_discount_value,
    });

    const prev = map.get(key) ?? {
      jurisdictionKey: key,
      state: (property?.state ?? 'Unknown').toUpperCase(),
      quoteCount: 0,
      taxableCents: 0,
      taxCents: 0,
    };
    prev.quoteCount += 1;
    prev.taxableCents += totals.after_quote_discount;
    prev.taxCents += totals.tax_cents;
    map.set(key, prev);
    totalTax += totals.tax_cents;
  }

  const rows = [...map.values()].sort((a, b) => b.taxCents - a.taxCents);

  return {
    rows,
    missingPropertyCount,
    summary: [
      { label: 'Tax collected (est.)', value: formatUsdFromCents(totalTax) },
      { label: 'Jurisdictions', value: String(rows.length) },
      {
        label: 'Missing property',
        value: missingPropertyCount > 0 ? String(missingPropertyCount) : 'None',
      },
    ],
  };
}
