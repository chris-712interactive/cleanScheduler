import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';
import type { ExistingCustomerRecord } from '@/lib/tenant/customerImport/types';

type Admin = SupabaseClient<Database>;

const PAGE_SIZE = 1000;

type IdentityJoin = {
  email: string | null;
  phone: string | null;
  first_name: string | null;
  last_name: string | null;
};

type ProfileJoin = {
  company_name: string | null;
  internal_notes: string | null;
};

function oneRecord<T>(value: T | T[] | null): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value;
}

export async function loadExistingCustomersForImport(
  admin: Admin,
  tenantId: string,
): Promise<ExistingCustomerRecord[]> {
  const records: ExistingCustomerRecord[] = [];
  let from = 0;

  for (;;) {
    const { data, error } = await admin
      .from('customers')
      .select(
        `
        id,
        external_ref,
        status,
        customer_identities (
          email,
          phone,
          first_name,
          last_name
        ),
        tenant_customer_profiles (
          company_name,
          internal_notes
        ),
        tenant_customer_properties (
          address_line1,
          postal_code
        )
      `,
      )
      .eq('tenant_id', tenantId)
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      throw new Error(error.message);
    }

    const rows = data ?? [];
    for (const row of rows) {
      const identity = oneRecord(row.customer_identities as IdentityJoin | IdentityJoin[] | null);
      const profile = oneRecord(row.tenant_customer_profiles as ProfileJoin | ProfileJoin[] | null);
      const properties = Array.isArray(row.tenant_customer_properties)
        ? row.tenant_customer_properties
        : [];
      records.push({
        customerId: row.id,
        externalRef: row.external_ref,
        email: identity?.email ?? null,
        phone: identity?.phone ? (normalizePhoneToE164(identity.phone) ?? identity.phone) : null,
        firstName: identity?.first_name ?? null,
        lastName: identity?.last_name ?? null,
        companyName: profile?.company_name ?? null,
        internalNotes: profile?.internal_notes ?? null,
        status: row.status === 'inactive' ? 'inactive' : 'active',
        properties: properties.map((property) => ({
          addressLine1: property.address_line1,
          postalCode: property.postal_code,
        })),
      });
    }

    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return records;
}
