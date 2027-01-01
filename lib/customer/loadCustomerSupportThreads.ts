import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

export type CustomerSupportThreadListRow = {
  id: string;
  subject: string;
  status: string;
  created_at: string;
  tenant_id: string;
  customer_id: string;
  tenants: { name: string; timezone?: string | null } | null;
};

/**
 * Lists support threads for the signed-in customer's linked records.
 * Call only after `getCustomerPortalContext`. The service-role client is
 * required because `authenticated` historically had no GRANT on this table,
 * and every query is still scoped to `customerIds`.
 */
export const CUSTOMER_SUPPORT_THREAD_PAGE_SIZE = 20;

export async function loadCustomerSupportThreads(
  admin: SupabaseClient<Database>,
  customerIds: string[],
  page = 1,
): Promise<{
  threads: CustomerSupportThreadListRow[];
  error: { message: string } | null;
  page: number;
  pageSize: number;
  hasMore: boolean;
}> {
  const safePage = Math.max(1, Math.trunc(page) || 1);
  if (customerIds.length === 0) {
    return {
      threads: [],
      error: null,
      page: safePage,
      pageSize: CUSTOMER_SUPPORT_THREAD_PAGE_SIZE,
      hasMore: false,
    };
  }

  const from = (safePage - 1) * CUSTOMER_SUPPORT_THREAD_PAGE_SIZE;
  const to = from + CUSTOMER_SUPPORT_THREAD_PAGE_SIZE;
  const { data, error } = await admin
    .from('customer_support_threads')
    .select(
      `
      id,
      subject,
      status,
      created_at,
      tenant_id,
      customer_id,
      tenants:tenants!inner ( name, timezone )
    `,
    )
    .in('customer_id', customerIds)
    .order('created_at', { ascending: false })
    .range(from, to);

  if (error) {
    return {
      threads: [],
      error: { message: error.message },
      page: safePage,
      pageSize: CUSTOMER_SUPPORT_THREAD_PAGE_SIZE,
      hasMore: false,
    };
  }

  const allowed = new Set(customerIds);
  const rows = ((data ?? []) as CustomerSupportThreadListRow[]).filter((row) =>
    allowed.has(row.customer_id),
  );
  const hasMore = rows.length > CUSTOMER_SUPPORT_THREAD_PAGE_SIZE;
  return {
    threads: rows.slice(0, CUSTOMER_SUPPORT_THREAD_PAGE_SIZE),
    error: null,
    page: safePage,
    pageSize: CUSTOMER_SUPPORT_THREAD_PAGE_SIZE,
    hasMore,
  };
}
