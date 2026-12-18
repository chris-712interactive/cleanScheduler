import type { QuickBooksEnvironment } from '@/lib/quickbooks/config';
import { intuitAccountingRequest } from '@/lib/quickbooks/http';
import { computeQuoteTotals, type QuoteLineForTotal } from '@/lib/tenant/quoteTotals';
import type { Database } from '@/lib/supabase/database.types';

export type QuickBooksTaxCode = { id: string; name: string; taxable: boolean };

export type QuickBooksTaxMapping = {
  taxableCodeId: string | null;
  nontaxableCodeId: string | null;
  knownCodeIds: readonly string[];
};

export type QuickBooksInvoiceTaxPlan = {
  lineCents: number;
  taxCodeId: string | null;
  totalTaxCents: number | null;
};

const TAX_CODE_ID = /^[A-Za-z0-9]{1,40}$/;

export const QUICKBOOKS_TAX_CODE_MISSING =
  'Choose a QuickBooks sales tax code before taxed invoices can sync.';

export const QUICKBOOKS_TAX_CODE_INVALID =
  'The QuickBooks sales tax code is not valid. Refresh tax codes and choose one again.';

type FetchLike = typeof fetch;

type QuoteTaxInput = Pick<
  Database['public']['Tables']['tenant_quotes']['Row'],
  'tax_mode' | 'tax_rate_bps' | 'quote_discount_kind' | 'quote_discount_value'
>;

function builtinTaxCodes(): QuickBooksTaxCode[] {
  return [
    { id: 'TAX', name: 'Taxable', taxable: true },
    { id: 'NON', name: 'Non-taxable', taxable: false },
  ];
}

export function parseQuickBooksTaxCodes(value: unknown): QuickBooksTaxCode[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const codes: QuickBooksTaxCode[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object') continue;
    const item = row as { id?: unknown; name?: unknown; taxable?: unknown };
    const id = typeof item.id === 'number' ? String(item.id) : item.id;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (typeof id !== 'string' || !TAX_CODE_ID.test(id) || !name || seen.has(id)) continue;
    seen.add(id);
    codes.push({ id, name: name.slice(0, 100), taxable: item.taxable === true });
  }
  return codes;
}

export function withBuiltinQuickBooksTaxCodes(codes: QuickBooksTaxCode[]): QuickBooksTaxCode[] {
  const byId = new Map(codes.map((code) => [code.id, code]));
  for (const builtin of builtinTaxCodes()) {
    if (!byId.has(builtin.id)) byId.set(builtin.id, builtin);
  }
  const rest = [...byId.values()].filter((code) => code.id !== 'TAX' && code.id !== 'NON');
  rest.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return [byId.get('TAX')!, byId.get('NON')!, ...rest];
}

export function quickBooksTaxMappingFromConnection(row: {
  taxable_tax_code_id?: string | null;
  nontaxable_tax_code_id?: string | null;
  tax_codes?: unknown;
}): QuickBooksTaxMapping {
  return {
    taxableCodeId: row.taxable_tax_code_id?.trim() || null,
    nontaxableCodeId: row.nontaxable_tax_code_id?.trim() || null,
    knownCodeIds: parseQuickBooksTaxCodes(row.tax_codes).map((code) => code.id),
  };
}

export function connectionHasQuickBooksTaxColumns(row: object): boolean {
  return Object.prototype.hasOwnProperty.call(row, 'tax_codes');
}

function acceptedCode(
  id: string | null | undefined,
  knownCodeIds: readonly string[],
): string | null {
  const trimmed = id?.trim() ?? '';
  if (!TAX_CODE_ID.test(trimmed)) return null;
  if (knownCodeIds.length > 0 && !knownCodeIds.includes(trimmed)) return null;
  return trimmed;
}

export function planQuickBooksInvoiceTax(input: {
  totalCents: number;
  taxCents: number;
  mapping: QuickBooksTaxMapping;
}): { ok: true; plan: QuickBooksInvoiceTaxPlan } | { ok: false; error: string } {
  const totalCents = Math.max(0, Math.round(input.totalCents));
  const taxCents = Math.max(0, Math.round(input.taxCents));
  if (taxCents <= 0) {
    return {
      ok: true,
      plan: {
        lineCents: totalCents,
        taxCodeId: acceptedCode(input.mapping.nontaxableCodeId, input.mapping.knownCodeIds),
        totalTaxCents: null,
      },
    };
  }
  if (taxCents >= totalCents) {
    return {
      ok: false,
      error:
        'Invoice sales tax is not less than the invoice total, so it was not sent to QuickBooks.',
    };
  }
  const raw = input.mapping.taxableCodeId?.trim() ?? '';
  if (!raw) return { ok: false, error: QUICKBOOKS_TAX_CODE_MISSING };
  const taxableCodeId = acceptedCode(raw, input.mapping.knownCodeIds);
  if (!taxableCodeId) return { ok: false, error: QUICKBOOKS_TAX_CODE_INVALID };
  return {
    ok: true,
    plan: {
      lineCents: totalCents - taxCents,
      taxCodeId: taxableCodeId,
      totalTaxCents: taxCents,
    },
  };
}

/**
 * Sales tax on an invoice that was created from a quote whose computed total
 * still matches the invoice. Header-only quotes are left untaxed here because
 * the stored quote total already includes tax and cannot be split safely.
 */
export function invoiceSalesTaxCents(input: {
  invoiceAmountCents: number;
  quote: QuoteTaxInput | null;
  lines: QuoteLineForTotal[];
}): number {
  if (!input.quote || input.lines.length === 0) return 0;
  const totals = computeQuoteTotals({
    lines: input.lines,
    header_subtotal_cents: null,
    tax_mode: input.quote.tax_mode,
    tax_rate_bps: input.quote.tax_rate_bps,
    quote_discount_kind: input.quote.quote_discount_kind,
    quote_discount_value: input.quote.quote_discount_value,
  });
  if (totals.tax_cents <= 0 || totals.total_cents !== input.invoiceAmountCents) return 0;
  return totals.tax_cents;
}

export async function listQuickBooksTaxCodes(input: {
  environment: QuickBooksEnvironment;
  realmId: string;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<QuickBooksTaxCode[]> {
  const query = 'select Id, Name, Active, Hidden, Taxable from TaxCode maxresults 100';
  const response = await intuitAccountingRequest({
    environment: input.environment,
    realmId: input.realmId,
    accessToken: input.accessToken,
    method: 'GET',
    path: `query?query=${encodeURIComponent(query)}`,
    operation: 'list-tax-codes',
    fetchImpl: input.fetchImpl,
  });
  if (response.status >= 400) {
    throw new Error('QuickBooks tax codes could not be loaded.');
  }
  const rows = (response.json as { QueryResponse?: { TaxCode?: unknown } } | null)?.QueryResponse
    ?.TaxCode;
  const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
  const parsed = parseQuickBooksTaxCodes(
    list.flatMap((row) => {
      const item = row as {
        Id?: unknown;
        Name?: unknown;
        Active?: unknown;
        Hidden?: unknown;
        Taxable?: unknown;
      };
      if (item.Active === false || item.Hidden === true) return [];
      return [{ id: item.Id, name: item.Name, taxable: item.Taxable === true }];
    }),
  );
  return withBuiltinQuickBooksTaxCodes(parsed);
}
