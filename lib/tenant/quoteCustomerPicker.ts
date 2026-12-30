import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

const PAGE_SIZE = 1000;

/**
 * A customer belongs on the new-quote picker when the tenant imported them,
 * or when a consultation form was saved (or that consultation was completed).
 */
export function customerQualifiesForQuotePicker(input: {
  importedAt: string | null;
  consultationFormCompleted: boolean;
}): boolean {
  return Boolean(input.importedAt) || input.consultationFormCompleted;
}

async function loadPagedById<T extends { id: string }>(
  fetchPage: (
    afterId: string | null,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  let afterId: string | null = null;
  for (;;) {
    const { data, error } = await fetchPage(afterId);
    if (error) return { rows: [], error: error.message };
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0) break;
    afterId = page[page.length - 1]!.id;
    if (page.length < PAGE_SIZE) break;
  }
  return { rows, error: null };
}

export async function loadQuotePickerEligibleCustomerIds(
  admin: Admin,
  tenantId: string,
): Promise<{ ids: Set<string>; error: string | null }> {
  const [imported, intake, completed] = await Promise.all([
    loadPagedById<{ id: string }>((afterId) => {
      let query = admin
        .from('customers')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('status', 'active')
        .not('imported_at', 'is', null)
        .order('id')
        .limit(PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    }),
    loadPagedById<{ id: string; customer_id: string }>((afterId) => {
      let query = admin
        .from('tenant_scheduled_visits')
        .select('id, customer_id')
        .eq('tenant_id', tenantId)
        .eq('visit_purpose', 'consultation')
        .neq('status', 'cancelled')
        .not('consultation_intake', 'is', null)
        .order('id')
        .limit(PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    }),
    loadPagedById<{ id: string; customer_id: string }>((afterId) => {
      let query = admin
        .from('tenant_scheduled_visits')
        .select('id, customer_id')
        .eq('tenant_id', tenantId)
        .eq('visit_purpose', 'consultation')
        .eq('status', 'completed')
        .order('id')
        .limit(PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    }),
  ]);

  const error = imported.error ?? intake.error ?? completed.error ?? null;
  if (error) return { ids: new Set(), error };

  const ids = new Set<string>();
  for (const row of imported.rows) ids.add(row.id);
  for (const row of intake.rows) ids.add(row.customer_id);
  for (const row of completed.rows) ids.add(row.customer_id);
  return { ids, error: null };
}

export async function customerQualifiesForNewQuote(
  admin: Admin,
  tenantId: string,
  customerId: string,
): Promise<boolean> {
  const { data: customer, error } = await admin
    .from('customers')
    .select('imported_at, status')
    .eq('id', customerId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error || !customer || customer.status !== 'active') return false;
  if (customer.imported_at) return true;

  const [completedRes, intakeRes] = await Promise.all([
    admin
      .from('tenant_scheduled_visits')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('customer_id', customerId)
      .eq('visit_purpose', 'consultation')
      .eq('status', 'completed'),
    admin
      .from('tenant_scheduled_visits')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('customer_id', customerId)
      .eq('visit_purpose', 'consultation')
      .neq('status', 'cancelled')
      .not('consultation_intake', 'is', null),
  ]);
  if (completedRes.error || intakeRes.error) return false;
  return (completedRes.count ?? 0) > 0 || (intakeRes.count ?? 0) > 0;
}
