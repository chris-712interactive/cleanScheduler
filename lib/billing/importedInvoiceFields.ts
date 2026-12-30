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
  return invoiceDisplayName({
    id: row.id,
    title: row.title,
    importedInvoiceId: importedInvoiceIdFromRow(row),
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

export function missingImportedInvoiceColumn(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  return isMissingColumnError(error, 'imported_invoice_id');
}

export async function collidingImportedInvoiceIds(
  db: SupabaseClient<Database>,
  tenantId: string,
): Promise<Set<string>> {
  const { data, error } = await db
    .from('tenant_invoices')
    .select('imported_invoice_id, imported_source')
    .eq('tenant_id', tenantId)
    .not('imported_invoice_id', 'is', null);
  if (error) return new Set();
  const sources = new Map<string, Set<string>>();
  for (const row of data ?? []) {
    const id = row.imported_invoice_id?.trim() ?? '';
    const source = row.imported_source?.trim() ?? '';
    if (!id || !source) continue;
    const set = sources.get(id) ?? new Set<string>();
    set.add(source);
    sources.set(id, set);
  }
  return new Set([...sources.entries()].filter(([, set]) => set.size > 1).map(([id]) => id));
}

export async function loadInvoiceImportedNumber(
  db: SupabaseClient<Database>,
  invoiceId: string,
  tenantId?: string,
): Promise<string | null> {
  let query = db.from('tenant_invoices').select('imported_invoice_id').eq('id', invoiceId);
  if (tenantId) query = query.eq('tenant_id', tenantId);
  const { data, error } = await query.maybeSingle();
  if (error && missingImportedInvoiceColumn(error)) return null;
  return data?.imported_invoice_id?.trim() || null;
}
