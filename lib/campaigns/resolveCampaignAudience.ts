import type { SupabaseClient } from '@supabase/supabase-js';
import { inviteTemplateCustomerFirstName } from '@/lib/tenant/customerIdentityName';
import type { Database } from '@/lib/supabase/database.types';
import { fetchAllCampaignAudienceRows } from '@/lib/campaigns/fetchAllCampaignAudienceRows';
import {
  customerIdsInRebookingWindow,
  defaultRebookingWindow,
  type RebookingVisit,
  type RebookingWindow,
} from '@/lib/campaigns/rebookingAudience';
import type { CampaignAudienceMember, CampaignAudiencePreset } from '@/lib/campaigns/types';

type CustomerRow = {
  id: string;
  status: string;
  customer_identities: {
    email: string | null;
    first_name: string | null;
    last_name: string | null;
    full_name: string | null;
    auth_user_id: string | null;
  } | null;
  tenant_customer_profiles: {
    marketing_email_opt_in: boolean;
    preferred_contact_method: 'email' | 'phone' | 'sms' | null;
  } | null;
  tenant_customer_properties:
    | {
        property_kind: string;
        is_primary: boolean;
      }[]
    | null;
};

function normalizeEmail(email: string | null | undefined): string | null {
  const value = email?.trim().toLowerCase();
  return value || null;
}

async function loadSuppressedEmails(
  admin: SupabaseClient<Database>,
  tenantId: string,
): Promise<Set<string>> {
  const rows = await fetchAllCampaignAudienceRows((from, to) =>
    admin
      .from('tenant_email_suppressions')
      .select('id, email_normalized')
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .range(from, to),
  );

  return new Set(rows.map((row) => row.email_normalized.toLowerCase()));
}

async function loadOpenBalanceCustomerIds(
  admin: SupabaseClient<Database>,
  tenantId: string,
): Promise<Set<string>> {
  const rows = await fetchAllCampaignAudienceRows((from, to) =>
    admin
      .from('tenant_invoices')
      .select('id, customer_id')
      .eq('tenant_id', tenantId)
      .eq('status', 'open')
      .order('id', { ascending: true })
      .range(from, to),
  );

  return new Set(rows.map((row) => row.customer_id).filter(Boolean));
}

async function loadCampaignAudienceCustomers(
  admin: SupabaseClient<Database>,
  tenantId: string,
): Promise<CustomerRow[]> {
  const rows = await fetchAllCampaignAudienceRows((from, to) =>
    admin
      .from('customers')
      .select(
        `
        id,
        status,
        customer_identities (
          email,
          first_name,
          last_name,
          full_name,
          auth_user_id
        ),
        tenant_customer_profiles (
          marketing_email_opt_in,
          preferred_contact_method
        ),
        tenant_customer_properties (
          property_kind,
          is_primary
        )
      `,
      )
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .range(from, to),
  );

  return rows as CustomerRow[];
}

async function loadRebookingCustomerIds(
  admin: SupabaseClient<Database>,
  tenantId: string,
  window: RebookingWindow,
  now: Date,
): Promise<Set<string>> {
  const [visitRows, ruleRows] = await Promise.all([
    fetchAllCampaignAudienceRows((from, to) =>
      admin
        .from('tenant_scheduled_visits')
        .select('id, customer_id, starts_at, status, visit_purpose')
        .eq('tenant_id', tenantId)
        .order('id', { ascending: true })
        .range(from, to),
    ),
    fetchAllCampaignAudienceRows((from, to) =>
      admin
        .from('recurring_appointment_rules')
        .select('id, customer_id')
        .eq('tenant_id', tenantId)
        .eq('is_active', true)
        .order('id', { ascending: true })
        .range(from, to),
    ),
  ]);

  const visits: RebookingVisit[] = visitRows.map((row) => ({
    customerId: row.customer_id,
    startsAt: row.starts_at,
    status: row.status,
    visitPurpose: row.visit_purpose,
  }));

  return customerIdsInRebookingWindow({
    visits,
    activeRecurringCustomerIds: ruleRows.map((row) => row.customer_id),
    now,
    window,
  });
}

function passesBaseMarketable(
  row: CustomerRow,
  suppressed: Set<string>,
): CampaignAudienceMember | null {
  if (row.status !== 'active') return null;
  if (!row.tenant_customer_profiles?.marketing_email_opt_in) return null;

  const email = normalizeEmail(row.customer_identities?.email);
  if (!email || suppressed.has(email)) return null;

  const identity = row.customer_identities;
  const firstName = identity
    ? inviteTemplateCustomerFirstName({
        first_name: identity.first_name,
        full_name: identity.full_name,
      })
    : 'there';
  const lastName = identity?.last_name?.trim() || '';
  const fullName =
    identity?.full_name?.trim() ||
    [identity?.first_name, identity?.last_name].filter(Boolean).join(' ').trim() ||
    firstName;

  return {
    customerId: row.id,
    email,
    firstName,
    lastName,
    fullName,
  };
}

function matchesPreset(
  row: CustomerRow,
  preset: CampaignAudiencePreset,
  openBalanceIds: Set<string>,
  rebookingIds: Set<string>,
): boolean {
  switch (preset) {
    case 'all_marketable':
      return true;
    case 'email_preferred': {
      const method = row.tenant_customer_profiles?.preferred_contact_method;
      return method == null || method === 'email';
    }
    case 'residential': {
      const properties = row.tenant_customer_properties ?? [];
      const primary = properties.find((p) => p.is_primary) ?? properties[0];
      return primary?.property_kind === 'residential';
    }
    case 'portal_nudge':
      return !row.customer_identities?.auth_user_id;
    case 'open_balance':
      return openBalanceIds.has(row.id);
    case 'rebooking':
      return rebookingIds.has(row.id);
    default:
      return false;
  }
}

export async function resolveCampaignAudience(params: {
  admin: SupabaseClient<Database>;
  tenantId: string;
  preset: CampaignAudiencePreset;
  rebookingWindow?: RebookingWindow;
  now?: Date;
}): Promise<CampaignAudienceMember[]> {
  const rebookingWindow = params.rebookingWindow ?? defaultRebookingWindow();
  const now = params.now ?? new Date();
  const [suppressed, openBalanceIds, rebookingIds, customerRows] = await Promise.all([
    loadSuppressedEmails(params.admin, params.tenantId),
    params.preset === 'open_balance'
      ? loadOpenBalanceCustomerIds(params.admin, params.tenantId)
      : Promise.resolve(new Set<string>()),
    params.preset === 'rebooking'
      ? loadRebookingCustomerIds(params.admin, params.tenantId, rebookingWindow, now)
      : Promise.resolve(new Set<string>()),
    loadCampaignAudienceCustomers(params.admin, params.tenantId),
  ]);

  const members: CampaignAudienceMember[] = [];
  for (const row of customerRows) {
    const base = passesBaseMarketable(row, suppressed);
    if (!base) continue;
    if (!matchesPreset(row, params.preset, openBalanceIds, rebookingIds)) continue;
    members.push(base);
  }

  return members;
}

export async function countCampaignAudiencePreview(params: {
  admin: SupabaseClient<Database>;
  tenantId: string;
  preset: CampaignAudiencePreset;
  rebookingWindow?: RebookingWindow;
}): Promise<number> {
  const audience = await resolveCampaignAudience(params);
  return audience.length;
}

export async function countCampaignAudiencePresets(params: {
  admin: SupabaseClient<Database>;
  tenantId: string;
  presets: CampaignAudiencePreset[];
}): Promise<Record<CampaignAudiencePreset, number>> {
  const entries = await Promise.all(
    params.presets.map(async (preset) => {
      const members = await resolveCampaignAudience({
        admin: params.admin,
        tenantId: params.tenantId,
        preset,
      });
      return [preset, members.length] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<CampaignAudiencePreset, number>;
}
