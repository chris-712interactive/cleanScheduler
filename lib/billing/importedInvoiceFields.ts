import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { invoiceDisplayName } from '@/lib/billing/formatInvoiceReference';

export function importedInvoiceIdFromRow(row: {
  imported_invoice_id?: string | null;
}): string | null {
  return row.imported_invoice_id?.trim() || null;
}

export function invoiceCheckoutName(row: {
  id: string;
  title?: string | null;
  imported_invoice_id?: string | null;
  imported_source?: string | null;
  showSource?: boolean;
}): string {
  const imported = importedInvoiceIdFromRow(row);
  if (imported) {
    return invoiceDisplayName({
      id: row.id,
      title: row.title,
      importedInvoiceId: imported,
      importedSourceLabel:
        row.showSource && row.imported_source
          ? row.imported_source === 'jobber'
            ? 'Jobber'
            : row.imported_source === 'housecall'
              ? 'Housecall Pro'
              : row.imported_source === 'generic'
                ? 'Spreadsheet'
                : row.imported_source
          : null,
    });
  }
  return row.title?.trim() || 'Invoice';
}

export function invoicePageTitle(row: {
  title?: string | null;
  imported_invoice_id?: string | null;
}): string | null | undefined {
  const imported = importedInvoiceIdFromRow(row);
  if (imported) return imported;
  return row.title;
}

export function missingImportedInvoiceColumn(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  return isMissingColumnError(error, 'imported_invoice_id');
}

const LOOKUP_BATCH = 100;
const LOOKUP_PAGE = 1000;

export async function collidingImportedInvoiceIds(
  db: SupabaseClient<Database>,
  tenantId: string,
  importedIds: string[],
): Promise<Set<string>> {
  const ids = [...new Set(importedIds.map((id) => id.trim()).filter(Boolean))];
  const sources = new Map<string, Set<string>>();
  for (let index = 0; index < ids.length; index += LOOKUP_BATCH) {
    const batch = ids.slice(index, index + LOOKUP_BATCH);
    let afterId: string | null = null;
    for (;;) {
      let query = db
        .from('tenant_invoices')
        .select('id, imported_invoice_id, imported_source')
        .eq('tenant_id', tenantId)
        .in('imported_invoice_id', batch)
        .order('id')
        .limit(LOOKUP_PAGE);
      if (afterId) query = query.gt('id', afterId);
      const { data, error } = await query;
      if (error) {
        if (!missingImportedInvoiceColumn(error)) {
          console.error('[importedInvoiceFields] collision lookup failed', error.message);
        }
        return new Set();
      }
      const page = data ?? [];
      for (const row of page) {
        const id = row.imported_invoice_id?.trim() ?? '';
        const source = row.imported_source?.trim() ?? '';
        if (!id || !source) continue;
        const set = sources.get(id) ?? new Set<string>();
        set.add(source);
        sources.set(id, set);
      }
      if (page.length < LOOKUP_PAGE) break;
      afterId = page[page.length - 1]!.id;
    }
  }
  return new Set([...sources.entries()].filter(([, set]) => set.size > 1).map(([id]) => id));
}

export async function loadInvoiceImportedNumber(
  db: SupabaseClient<Database>,
  invoiceId: string,
  tenantId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('tenant_invoices')
    .select('imported_invoice_id')
    .eq('id', invoiceId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) {
    if (!missingImportedInvoiceColumn(error)) {
      console.error('[importedInvoiceFields] imported number lookup failed', error.message);
    }
    return null;
  }
  return data?.imported_invoice_id?.trim() || null;
}
