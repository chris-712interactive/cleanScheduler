import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { QUOTE_ADDON_LIBRARY } from '@/lib/tenant/quoteScopeTemplates';
import {
  computeQuoteTotals,
  effectiveLineSubtotalCents,
  type QuoteDiscountKind,
  type QuoteLineDiscountKind,
  type QuoteTaxMode,
} from '@/lib/tenant/quoteTotals';

type Admin = SupabaseClient<Database>;

const ADDON_LABELS = new Set(
  QUOTE_ADDON_LIBRARY.map((addon) => addon.service_label.trim().toLowerCase()),
);

export type VisitExtraService = {
  id: string;
  label: string;
  amountCents: number;
};

export type QuoteLineForExtras = {
  id: string;
  service_label: string;
  display_title?: string | null;
  frequency: Database['public']['Enums']['quote_line_frequency'];
  amount_cents: number;
  line_discount_kind: QuoteLineDiscountKind;
  line_discount_value: number;
  service_template_id: string | null;
  sort_order: number;
};

export type QuotePricingForExtras = {
  amount_cents: number | null;
  tax_mode: QuoteTaxMode;
  tax_rate_bps: number;
  quote_discount_kind: QuoteDiscountKind;
  quote_discount_value: number;
};

export type InvoiceCompletionLineItem = {
  label: string;
  amountCents: number;
  kind: 'base' | 'extra' | 'discount' | 'tax' | 'adjustment';
  quoteLineItemId?: string;
};

export function invoiceLineItemsTotalCents(items: readonly InvoiceCompletionLineItem[]): number {
  return items.reduce((sum, item) => sum + item.amountCents, 0);
}

function keptQuoteLinesForCompletion(
  lines: readonly QuoteLineForExtras[],
  extraServices: readonly VisitExtraService[],
  selectedIds: readonly string[],
): QuoteLineForExtras[] {
  const extraIds = new Set(extraServices.map((extra) => extra.id));
  const selected = new Set(selectedIds);
  return lines.filter((line) => !extraIds.has(line.id) || selected.has(line.id));
}

function quoteTotalsForKeptLines(
  quote: QuotePricingForExtras,
  keptLines: readonly QuoteLineForExtras[],
) {
  return computeQuoteTotals({
    lines: [...keptLines],
    header_subtotal_cents: null,
    tax_mode: quote.tax_mode,
    tax_rate_bps: quote.tax_rate_bps,
    quote_discount_kind: quote.quote_discount_kind,
    quote_discount_value: quote.quote_discount_value,
  });
}

export function parseStoredAppliedExtras(value: unknown): VisitExtraService[] {
  if (!Array.isArray(value)) return [];
  const extras: VisitExtraService[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object') continue;
    const record = row as { id?: unknown; label?: unknown; amountCents?: unknown };
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const label = typeof record.label === 'string' ? record.label.trim() : '';
    const amountCents = Number(record.amountCents);
    if (!id || !label || !Number.isFinite(amountCents) || amountCents < 0) continue;
    extras.push({ id, label, amountCents: Math.round(amountCents) });
  }
  return extras;
}

export function extraServiceLabel(
  line: Pick<QuoteLineForExtras, 'service_label' | 'display_title'>,
): string {
  return line.display_title?.trim() || line.service_label.trim();
}

export function isQuoteLineExtraService(
  line: QuoteLineForExtras,
  params: {
    visitQuoteLineItemId: string | null;
    templateKindById: ReadonlyMap<
      string,
      Database['public']['Enums']['tenant_service_template_kind']
    >;
    lines: readonly QuoteLineForExtras[];
  },
): boolean {
  const templateKind = line.service_template_id
    ? params.templateKindById.get(line.service_template_id)
    : undefined;
  if (templateKind === 'addon') return true;
  if (ADDON_LABELS.has(line.service_label.trim().toLowerCase())) return true;

  if (params.visitQuoteLineItemId && line.id === params.visitQuoteLineItemId) return false;

  const others = params.lines.filter((row) => row.id !== line.id);
  const hasBaseSibling = others.some((row) => {
    const kind = row.service_template_id
      ? params.templateKindById.get(row.service_template_id)
      : undefined;
    if (kind === 'addon') return false;
    if (ADDON_LABELS.has(row.service_label.trim().toLowerCase())) return false;
    return true;
  });
  if (!hasBaseSibling) return false;

  if (params.visitQuoteLineItemId && line.frequency === 'one_time') return true;
  if (!params.visitQuoteLineItemId && line.frequency === 'one_time') {
    return params.lines.some((row) => row.frequency !== 'one_time');
  }
  return false;
}

export function extraServicesFromQuoteLines(
  lines: readonly QuoteLineForExtras[],
  params: {
    visitQuoteLineItemId: string | null;
    templateKindById: ReadonlyMap<
      string,
      Database['public']['Enums']['tenant_service_template_kind']
    >;
  },
): VisitExtraService[] {
  return [...lines]
    .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
    .filter((line) =>
      isQuoteLineExtraService(line, {
        visitQuoteLineItemId: params.visitQuoteLineItemId,
        templateKindById: params.templateKindById,
        lines,
      }),
    )
    .map((line) => ({
      id: line.id,
      label: extraServiceLabel(line),
      amountCents: effectiveLineSubtotalCents(line),
    }))
    .filter((line) => line.amountCents > 0);
}

export function extrasIncludedInJobPrice(params: {
  jobPriceCents: number;
  extraServices: readonly VisitExtraService[];
  quoteAmountCents: number | null;
  primaryLineAmountCents: number | null;
}): boolean {
  const extrasSum = params.extraServices.reduce((sum, extra) => sum + extra.amountCents, 0);
  if (extrasSum <= 0 || params.jobPriceCents <= 0) return false;
  if (params.quoteAmountCents != null && params.jobPriceCents === params.quoteAmountCents) {
    return true;
  }
  if (
    params.primaryLineAmountCents != null &&
    params.jobPriceCents === params.primaryLineAmountCents
  ) {
    return false;
  }
  return params.jobPriceCents >= extrasSum;
}

export function parseSelectedExtraServiceIds(
  rawIds: readonly string[],
  extraServices: readonly VisitExtraService[],
  extrasSubmitted: boolean,
): { ids: string[] } | { error: string } {
  const allowed = new Set(extraServices.map((extra) => extra.id));
  if (!extrasSubmitted) {
    return { ids: extraServices.map((extra) => extra.id) };
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawIds) {
    const id = raw.trim();
    if (!id) continue;
    if (!allowed.has(id)) {
      return { error: 'One of the selected extra services is not on this job.' };
    }
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return { ids };
}

export function billedCentsAfterExtraSelection(params: {
  jobPriceCents: number;
  extraServices: readonly VisitExtraService[];
  selectedIds: readonly string[];
  extrasIncluded: boolean;
  quote: QuotePricingForExtras | null;
  lines: readonly QuoteLineForExtras[];
}): { billedCents: number; appliedExtras: VisitExtraService[] } | { error: string } {
  const selected = new Set(params.selectedIds);
  const appliedExtras = params.extraServices.filter((extra) => selected.has(extra.id));
  if (!params.extrasIncluded) {
    if (params.jobPriceCents <= 0) return { error: 'This job does not have a price yet.' };
    return { billedCents: params.jobPriceCents, appliedExtras };
  }

  const unchecked = params.extraServices.filter((extra) => !selected.has(extra.id));
  if (unchecked.length === 0) {
    return { billedCents: params.jobPriceCents, appliedExtras };
  }

  const quoteAmount = params.quote?.amount_cents ?? null;
  if (params.quote && quoteAmount != null && params.jobPriceCents === quoteAmount) {
    const keptLines = keptQuoteLinesForCompletion(
      params.lines,
      params.extraServices,
      params.selectedIds,
    );
    const totals = quoteTotalsForKeptLines(params.quote, keptLines);
    if (totals.total_cents <= 0) {
      return { error: 'The remaining job amount must be greater than zero.' };
    }
    return { billedCents: totals.total_cents, appliedExtras };
  }

  const uncheckedSum = unchecked.reduce((sum, extra) => sum + extra.amountCents, 0);
  const billedCents = params.jobPriceCents - uncheckedSum;
  if (billedCents <= 0) {
    return { error: 'The remaining job amount must be greater than zero.' };
  }
  return { billedCents, appliedExtras };
}

export function invoiceLineItemsForCompletion(params: {
  visitTitle: string;
  billedCents: number;
  extraServices: readonly VisitExtraService[];
  appliedExtras: readonly VisitExtraService[];
  extrasIncluded: boolean;
  lines: readonly QuoteLineForExtras[];
  quote?: QuotePricingForExtras | null;
}): InvoiceCompletionLineItem[] {
  const extraIds = new Set(params.extraServices.map((extra) => extra.id));
  const appliedIds = new Set(params.appliedExtras.map((extra) => extra.id));
  const items: InvoiceCompletionLineItem[] = [];

  if (params.extrasIncluded) {
    const keptLines = [...params.lines]
      .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
      .filter((line) => !extraIds.has(line.id) || appliedIds.has(line.id));
    for (const line of keptLines) {
      items.push({
        label: extraServiceLabel(line),
        amountCents: effectiveLineSubtotalCents(line),
        kind: extraIds.has(line.id) ? 'extra' : 'base',
        quoteLineItemId: line.id,
      });
    }
    if (params.quote) {
      const totals = quoteTotalsForKeptLines(params.quote, keptLines);
      if (totals.quote_discount_cents > 0) {
        items.push({
          label: 'Quote discount',
          amountCents: -totals.quote_discount_cents,
          kind: 'discount',
        });
      }
      if (totals.tax_cents > 0) {
        items.push({
          label: 'Tax',
          amountCents: totals.tax_cents,
          kind: 'tax',
        });
      }
    }
  }

  if (items.length === 0) {
    items.push({
      label: params.visitTitle.trim() || 'Service visit',
      amountCents: params.billedCents,
      kind: 'base',
    });
  }

  const lineSum = invoiceLineItemsTotalCents(items);
  if (lineSum !== params.billedCents) {
    items.push({
      label: 'Adjustment',
      amountCents: params.billedCents - lineSum,
      kind: 'adjustment',
    });
  }

  return items;
}

export async function loadVisitQuoteExtraServices(
  admin: Admin,
  params: {
    tenantId: string;
    quoteId: string | null;
    quoteLineItemId: string | null;
  },
): Promise<{
  extraServices: VisitExtraService[];
  lines: QuoteLineForExtras[];
  quote: QuotePricingForExtras | null;
  primaryLineAmountCents: number | null;
}> {
  if (!params.quoteId) {
    return { extraServices: [], lines: [], quote: null, primaryLineAmountCents: null };
  }

  const { data: quote } = await admin
    .from('tenant_quotes')
    .select('id, amount_cents, tax_mode, tax_rate_bps, quote_discount_kind, quote_discount_value')
    .eq('id', params.quoteId)
    .eq('tenant_id', params.tenantId)
    .maybeSingle();

  const { data: lineRows } = await admin
    .from('tenant_quote_line_items')
    .select(
      'id, service_label, display_title, frequency, amount_cents, line_discount_kind, line_discount_value, service_template_id, sort_order',
    )
    .eq('quote_id', params.quoteId)
    .eq('tenant_id', params.tenantId)
    .order('sort_order', { ascending: true });

  const lines = (lineRows ?? []) as QuoteLineForExtras[];
  const templateIds = [
    ...new Set(
      lines.map((line) => line.service_template_id).filter((id): id is string => Boolean(id)),
    ),
  ];
  const templateKindById = new Map<
    string,
    Database['public']['Enums']['tenant_service_template_kind']
  >();
  if (templateIds.length > 0) {
    const { data: templates } = await admin
      .from('tenant_service_templates')
      .select('id, kind')
      .eq('tenant_id', params.tenantId)
      .in('id', templateIds);
    for (const template of templates ?? []) {
      templateKindById.set(template.id, template.kind);
    }
  }

  const extraServices = extraServicesFromQuoteLines(lines, {
    visitQuoteLineItemId: params.quoteLineItemId,
    templateKindById,
  });
  const primary = params.quoteLineItemId
    ? lines.find((line) => line.id === params.quoteLineItemId)
    : null;

  return {
    extraServices,
    lines,
    quote: quote
      ? {
          amount_cents: quote.amount_cents,
          tax_mode: quote.tax_mode,
          tax_rate_bps: quote.tax_rate_bps,
          quote_discount_kind: quote.quote_discount_kind,
          quote_discount_value: quote.quote_discount_value,
        }
      : null,
    primaryLineAmountCents: primary ? effectiveLineSubtotalCents(primary) : null,
  };
}
