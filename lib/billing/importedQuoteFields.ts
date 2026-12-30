import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { sourceLabel } from '@/lib/tenant/billingImport/profiles';
import type { BillingImportSource } from '@/lib/tenant/billingImport/types';

export function importedQuoteIdFromRow(row: { imported_quote_id?: string | null }): string | null {
  return row.imported_quote_id?.trim() || null;
}

export function missingImportedQuoteColumn(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  return isMissingColumnError(error, 'imported_quote_id');
}

export function quoteDisplayLabel(params: {
  title: string;
  importedQuoteId?: string | null;
  importedSource?: string | null;
  showSource?: boolean;
}): string {
  const imported = params.importedQuoteId?.trim() ?? '';
  if (!imported) return params.title;
  const source =
    params.showSource && params.importedSource
      ? ` · ${sourceLabel(params.importedSource as BillingImportSource)}`
      : '';
  return `${params.title} · Quote ${imported}${source}`;
}

export function collidingImportedRefs(
  rows: Array<{ importedId?: string | null; source?: string | null }>,
): Set<string> {
  const sourcesById = new Map<string, Set<string>>();
  for (const row of rows) {
    const id = row.importedId?.trim() ?? '';
    const source = row.source?.trim() ?? '';
    if (!id || !source) continue;
    const set = sourcesById.get(id) ?? new Set<string>();
    set.add(source);
    sourcesById.set(id, set);
  }
  const colliding = new Set<string>();
  for (const [id, sources] of sourcesById) {
    if (sources.size > 1) colliding.add(id);
  }
  return colliding;
}

export async function loadImportedQuoteNumber(
  db: SupabaseClient<Database>,
  quoteId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('tenant_quotes')
    .select('imported_quote_id')
    .eq('id', quoteId)
    .maybeSingle();
  if (error && missingImportedQuoteColumn(error)) return null;
  return data?.imported_quote_id?.trim() || null;
}

export async function quoteNotificationTitle(
  db: SupabaseClient<Database>,
  quoteId: string,
  fallbackTitle: string,
): Promise<string> {
  const { data, error } = await db
    .from('tenant_quotes')
    .select('title, imported_quote_id')
    .eq('id', quoteId)
    .maybeSingle();
  if (error && missingImportedQuoteColumn(error)) return fallbackTitle;
  if (!data) return fallbackTitle;
  return quoteDisplayLabel({
    title: data.title?.trim() || fallbackTitle,
    importedQuoteId: data.imported_quote_id,
  });
}
