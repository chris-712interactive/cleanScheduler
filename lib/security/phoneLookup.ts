import type { SupabaseClient } from '@supabase/supabase-js';
import { canonicalPhoneDigits } from '@/lib/security/columnEncryption';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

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

/** Tenant customer identity ids whose decrypted phone matches the query text. */
export async function identityIdsMatchingPhoneQuery(
  admin: Admin,
  tenantId: string,
  query: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from('customers')
    .select('customer_identity_id, customer_identities ( phone )')
    .eq('tenant_id', tenantId);
  if (error) throw new Error(error.message);

  const ids: string[] = [];
  for (const row of data ?? []) {
    const identity = row.customer_identities as
      { phone: string | null } | { phone: string | null }[] | null;
    const phone = Array.isArray(identity) ? identity[0]?.phone : identity?.phone;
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
  const { data, error } = await admin
    .from('customers')
    .select('id, tenant_id, customer_identities!inner(phone)')
    .eq('tenant_id', tenantId);
  if (error) throw new Error(error.message);

  const matches: { id: string; tenant_id: string; phone: string | null }[] = [];
  for (const row of data ?? []) {
    const identity = row.customer_identities as
      { phone: string | null } | { phone: string | null }[];
    const stored = Array.isArray(identity) ? identity[0]?.phone : identity?.phone;
    if (phonesMatch(stored, phone)) {
      matches.push({ id: row.id, tenant_id: row.tenant_id, phone: stored ?? null });
    }
  }
  return matches;
}
