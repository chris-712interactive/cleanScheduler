import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveTenantSmsCommunicationAllowed } from '@/lib/billing/smsCredits';
import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';
import type { Database } from '@/lib/supabase/database.types';
import {
  customerHasAnyNameParts,
  formatCustomerDisplayName,
} from '@/lib/tenant/customerIdentityName';
import { textStartEligibility } from '@/lib/tenant/officeMessageDelivery';

type Admin = SupabaseClient<Database>;

const PAGE = 1000;

export type OfficeComposeCustomer = {
  id: string;
  name: string;
  textAllowed: boolean;
  textReason: string | null;
};

function identityOf(value: unknown): {
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  phone: string | null;
} | null {
  if (!value) return null;
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== 'object') return null;
  const ident = row as {
    first_name?: string | null;
    last_name?: string | null;
    full_name?: string | null;
    phone?: string | null;
  };
  return {
    first_name: ident.first_name ?? null,
    last_name: ident.last_name ?? null,
    full_name: ident.full_name ?? null,
    phone: ident.phone ?? null,
  };
}

function profileOptIn(value: unknown): boolean {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== 'object') return false;
  return (row as { sms_transactional_opt_in?: boolean }).sms_transactional_opt_in === true;
}

export async function loadOfficeComposeCustomers(
  admin: Admin,
  tenantId: string,
): Promise<OfficeComposeCustomer[]> {
  const [smsAllowed, settings, optedOut] = await Promise.all([
    resolveTenantSmsCommunicationAllowed(admin, tenantId),
    admin
      .from('tenant_operational_settings')
      .select('sms_inbound_e164')
      .eq('tenant_id', tenantId)
      .maybeSingle(),
    loadOptedOutPhones(admin, tenantId),
  ]);

  const inboundNumber = settings.data?.sms_inbound_e164 ?? null;
  const customers: OfficeComposeCustomer[] = [];

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from('customers')
      .select(
        `
        id,
        customer_identities ( first_name, last_name, full_name, phone ),
        tenant_customer_profiles ( sms_transactional_opt_in )
      `,
      )
      .eq('tenant_id', tenantId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);

    if (error || !data?.length) break;

    for (const row of data) {
      const identity = identityOf(row.customer_identities);
      const name =
        identity && customerHasAnyNameParts(identity)
          ? formatCustomerDisplayName(identity)
          : 'Customer';
      const phone = normalizePhoneToE164(identity?.phone ?? '');
      const eligibility = textStartEligibility({
        smsAllowed,
        inboundNumber,
        phone: identity?.phone ?? null,
        optedIn: profileOptIn(row.tenant_customer_profiles),
        optedOut: Boolean(phone && optedOut.has(phone)),
      });
      customers.push({
        id: row.id,
        name: name === 'Unnamed' ? 'Customer' : name,
        textAllowed: eligibility.allowed,
        textReason: eligibility.allowed ? null : eligibility.reason,
      });
    }

    if (data.length < PAGE) break;
  }

  return customers.sort((left, right) => left.name.localeCompare(right.name));
}

async function loadOptedOutPhones(admin: Admin, tenantId: string): Promise<Set<string>> {
  const phones = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from('tenant_sms_opt_outs')
      .select('phone_e164, opted_out')
      .eq('tenant_id', tenantId)
      .eq('opted_out', true)
      .range(from, from + PAGE - 1);
    if (error || !data?.length) break;
    for (const row of data) {
      const phone = normalizePhoneToE164(row.phone_e164);
      if (phone) phones.add(phone);
    }
    if (data.length < PAGE) break;
  }
  return phones;
}
