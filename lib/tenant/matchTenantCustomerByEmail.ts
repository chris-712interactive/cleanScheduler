import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

export type TenantCustomerEmailMatch = {
  customerId: string;
  displayName: string;
  email: string;
};

function identityEmail(
  value:
    | {
        email?: string | null;
        first_name?: string | null;
        last_name?: string | null;
        full_name?: string | null;
      }
    | {
        email?: string | null;
        first_name?: string | null;
        last_name?: string | null;
        full_name?: string | null;
      }[]
    | null,
): {
  email: string;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
} | null {
  const row = Array.isArray(value) ? value[0] : value;
  const email = row?.email?.trim().toLowerCase() ?? '';
  if (!email) return null;
  return {
    email,
    firstName: row?.first_name ?? null,
    lastName: row?.last_name ?? null,
    fullName: row?.full_name ?? null,
  };
}

function displayName(identity: {
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  email: string;
}): string {
  const full = identity.fullName?.trim();
  if (full) return full;
  const joined = [identity.firstName, identity.lastName].filter(Boolean).join(' ').trim();
  return joined || identity.email;
}

/** Active customers in this tenant whose identity email matches, case-insensitive. */
export async function listTenantCustomerEmailIndex(
  admin: Admin,
  tenantId: string,
): Promise<TenantCustomerEmailMatch[]> {
  const { data, error } = await admin
    .from('customers')
    .select('id, customer_identities!inner ( email, first_name, last_name, full_name )')
    .eq('tenant_id', tenantId)
    .eq('status', 'active');
  if (error || !data) return [];

  const matches: TenantCustomerEmailMatch[] = [];
  for (const row of data) {
    const identity = identityEmail(
      row.customer_identities as
        | {
            email?: string | null;
            first_name?: string | null;
            last_name?: string | null;
            full_name?: string | null;
          }
        | {
            email?: string | null;
            first_name?: string | null;
            last_name?: string | null;
            full_name?: string | null;
          }[]
        | null,
    );
    if (!identity) continue;
    matches.push({
      customerId: row.id,
      displayName: displayName(identity),
      email: identity.email,
    });
  }
  return matches;
}

export async function findTenantCustomerByEmail(
  admin: Admin,
  tenantId: string,
  email: string,
): Promise<TenantCustomerEmailMatch | null> {
  const needle = email.trim().toLowerCase();
  if (!needle) return null;
  const index = await listTenantCustomerEmailIndex(admin, tenantId);
  return index.find((row) => row.email === needle) ?? null;
}

export function normalizeAddressKey(parts: {
  line1?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
}): string {
  return [parts.line1, parts.city, parts.state, parts.postalCode]
    .map((part) => (part ?? '').trim().toLowerCase().replace(/\s+/g, ' '))
    .join('|');
}

export async function findMatchingCustomerProperty(
  admin: Admin,
  tenantId: string,
  customerId: string,
  address: {
    line1?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
  },
): Promise<string | null> {
  const needle = normalizeAddressKey(address);
  if (!address.line1?.trim()) return null;

  const { data } = await admin
    .from('tenant_customer_properties')
    .select('id, address_line1, city, state, postal_code, is_primary')
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId)
    .order('is_primary', { ascending: false });

  for (const row of data ?? []) {
    const key = normalizeAddressKey({
      line1: row.address_line1,
      city: row.city,
      state: row.state,
      postalCode: row.postal_code,
    });
    if (key === needle) return row.id;
  }
  return null;
}
