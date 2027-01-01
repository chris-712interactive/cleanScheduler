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
export async function loadCustomerSupportThreads(
  admin: SupabaseClient<Database>,
  customerIds: string[],
): Promise<{ threads: CustomerSupportThreadListRow[]; error: { message: string } | null }> {
  if (customerIds.length === 0) {
    return { threads: [], error: null };
  }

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
    .order('created_at', { ascending: false });

  if (error) {
    return { threads: [], error: { message: error.message } };
  }

  const allowed = new Set(customerIds);
  const threads = ((data ?? []) as CustomerSupportThreadListRow[]).filter((row) =>
    allowed.has(row.customer_id),
  );
  return { threads, error: null };
}
