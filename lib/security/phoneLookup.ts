import type { SupabaseClient } from '@supabase/supabase-js';
import { canonicalPhoneDigits } from '@/lib/security/columnEncryption';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

/** PostgREST max_rows. Page by id so a workspace larger than one page is fully scanned. */
export const PHONE_LOOKUP_PAGE_SIZE = 1000;

function phoneMatchesQuery(phone: string | null | undefined, query: string): boolean {
  if (!phone) return false;
  const trimmed = query.trim();
  if (!trimmed) return false;
  if (phone.toLowerCase().includes(trimmed.toLowerCase())) return true;
  const queryDigits = trimmed.replace(/\D/g, '');
  if (queryDigits.length < 3) return false;
  const phoneDigits = phone.replace(/\D/g, '');
  return phoneDigits.includes(queryDigits);
}

function phonesMatch(stored: string | null | undefined, target: string): boolean {
  if (!stored) return false;
  const left = canonicalPhoneDigits(stored);
  const right = canonicalPhoneDigits(target);
  return Boolean(left && right && left === right);
}

function identityPhone(
  value: { phone: string | null } | { phone: string | null }[] | null | undefined,
): string | null {
  if (!value) return null;
  const identity = Array.isArray(value) ? value[0] : value;
  return identity?.phone ?? null;
}

async function loadTenantCustomerPhoneRows(
  admin: Admin,
  tenantId: string,
  select: string,
): Promise<
  {
    id: string;
    tenant_id: string;
    customer_identity_id: string | null;
    customer_identities: { phone: string | null } | { phone: string | null }[] | null;
  }[]
> {
  const rows: {
    id: string;
    tenant_id: string;
    customer_identity_id: string | null;
    customer_identities: { phone: string | null } | { phone: string | null }[] | null;
  }[] = [];

  for (let from = 0; ; from += PHONE_LOOKUP_PAGE_SIZE) {
    const { data, error } = await admin
      .from('customers')
      .select(select)
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .range(from, from + PHONE_LOOKUP_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as unknown as typeof rows;
    rows.push(...page);
    if (page.length < PHONE_LOOKUP_PAGE_SIZE) break;
  }

  return rows;
}

/** Tenant customer identity ids whose decrypted phone matches the query text. */
export async function identityIdsMatchingPhoneQuery(
  admin: Admin,
  tenantId: string,
  query: string,
): Promise<string[]> {
  const data = await loadTenantCustomerPhoneRows(
    admin,
    tenantId,
    'id, tenant_id, customer_identity_id, customer_identities ( phone )',
  );

  const ids: string[] = [];
  for (const row of data) {
    const phone = identityPhone(row.customer_identities);
    if (phoneMatchesQuery(phone, query) && row.customer_identity_id) {
      ids.push(row.customer_identity_id);
    }
  }
  return ids;
}

/** Customers in one workspace whose decrypted identity phone matches this number. */
export async function customersMatchingPhone(
  admin: Admin,
  tenantId: string,
  phone: string,
): Promise<{ id: string; tenant_id: string; phone: string | null }[]> {
  const data = await loadTenantCustomerPhoneRows(
    admin,
    tenantId,
    'id, tenant_id, customer_identity_id, customer_identities!inner(phone)',
  );

  const matches: { id: string; tenant_id: string; phone: string | null }[] = [];
  for (const row of data) {
    const stored = identityPhone(row.customer_identities);
    if (phonesMatch(stored, phone)) {
      matches.push({ id: row.id, tenant_id: row.tenant_id, phone: stored });
    }
  }
  return matches;
}
