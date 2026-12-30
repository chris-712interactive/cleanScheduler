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

const LOOKUP_BATCH = 100;
const LOOKUP_PAGE = 1000;

export async function collidingImportedQuoteIds(
  db: SupabaseClient<Database>,
  tenantId: string,
  importedIds: string[],
): Promise<Set<string>> {
  const ids = [...new Set(importedIds.map((id) => id.trim()).filter(Boolean))];
  const rows: Array<{ importedId?: string | null; source?: string | null }> = [];
  for (let index = 0; index < ids.length; index += LOOKUP_BATCH) {
    const batch = ids.slice(index, index + LOOKUP_BATCH);
    let afterId: string | null = null;
    for (;;) {
      let query = db
        .from('tenant_quotes')
        .select('id, imported_quote_id, imported_source')
        .eq('tenant_id', tenantId)
        .in('imported_quote_id', batch)
        .order('id')
        .limit(LOOKUP_PAGE);
      if (afterId) query = query.gt('id', afterId);
      const { data, error } = await query;
      if (error) {
        if (!missingImportedQuoteColumn(error)) {
          console.error('[importedQuoteFields] collision lookup failed', error.message);
        }
        return new Set();
      }
      const page = data ?? [];
      for (const row of page) {
        rows.push({ importedId: row.imported_quote_id, source: row.imported_source });
      }
      if (page.length < LOOKUP_PAGE) break;
      afterId = page[page.length - 1]!.id;
    }
  }
  return collidingImportedRefs(rows);
}

export async function loadImportedQuoteNumber(
  db: SupabaseClient<Database>,
  quoteId: string,
  tenantId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('tenant_quotes')
    .select('imported_quote_id')
    .eq('id', quoteId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) {
    if (!missingImportedQuoteColumn(error)) {
      console.error('[importedQuoteFields] imported number lookup failed', error.message);
    }
    return null;
  }
  return data?.imported_quote_id?.trim() || null;
}

export async function quoteNotificationTitle(
  db: SupabaseClient<Database>,
  tenantId: string,
  quoteId: string,
  fallbackTitle: string,
): Promise<string> {
  const { data, error } = await db
    .from('tenant_quotes')
    .select('imported_quote_id')
    .eq('id', quoteId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) {
    if (!missingImportedQuoteColumn(error)) {
      console.error('[importedQuoteFields] quote notification lookup failed', error.message);
    }
    return fallbackTitle;
  }
  const imported = data?.imported_quote_id?.trim() ?? '';
  if (!imported) return fallbackTitle;
  return quoteDisplayLabel({ title: fallbackTitle, importedQuoteId: imported });
}
