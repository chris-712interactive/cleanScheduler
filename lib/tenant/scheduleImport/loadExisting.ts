import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';
import type {
  ExistingScheduleCustomer,
  ExistingScheduleSeries,
  ExistingScheduleVisit,
} from '@/lib/tenant/scheduleImport/types';

type Admin = SupabaseClient<Database>;
const PAGE_SIZE = 1000;

type IdentityJoin = {
  email: string | null;
  phone: string | null;
  first_name: string | null;
  last_name: string | null;
};

function oneRecord<T>(value: T | T[] | null): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value;
}

async function loadPagedById<T extends { id: string }>(
  fetchPage: (
    afterId: string | null,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let afterId: string | null = null;
  for (;;) {
    const { data, error } = await fetchPage(afterId);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0) break;
    afterId = page[page.length - 1]!.id;
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

export async function loadExistingCustomersForScheduleImport(
  admin: Admin,
  tenantId: string,
): Promise<ExistingScheduleCustomer[]> {
  const rows = await loadPagedById<{
    id: string;
    external_ref: string | null;
    customer_identities: IdentityJoin | IdentityJoin[] | null;
    tenant_customer_properties: Array<{
      id: string;
      address_line1: string | null;
      postal_code: string | null;
      is_primary: boolean | null;
    }> | null;
  }>((afterId) => {
    let query = admin
      .from('customers')
      .select(
        `
        id,
        external_ref,
        customer_identities (
          email,
          phone,
          first_name,
          last_name
        ),
        tenant_customer_properties (
          id,
          address_line1,
          postal_code,
          is_primary
        )
      `,
      )
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });

  return rows.map((row) => {
    const identity = oneRecord(row.customer_identities);
    const properties = Array.isArray(row.tenant_customer_properties)
      ? row.tenant_customer_properties
      : [];
    return {
      customerId: row.id,
      externalRef: row.external_ref,
      email: identity?.email ?? null,
      phone: identity?.phone ? (normalizePhoneToE164(identity.phone) ?? identity.phone) : null,
      firstName: identity?.first_name ?? null,
      lastName: identity?.last_name ?? null,
      properties: properties.map((property) => ({
        propertyId: property.id,
        addressLine1: property.address_line1,
        postalCode: property.postal_code,
        isPrimary: Boolean(property.is_primary),
      })),
    };
  });
}

export async function loadExistingVisitsForScheduleImport(
  admin: Admin,
  tenantId: string,
  sinceIso = new Date(Date.now() - 2 * 86_400_000).toISOString(),
): Promise<ExistingScheduleVisit[]> {
  try {
    const rows = await loadPagedById<{
      id: string;
      customer_id: string;
      property_id: string | null;
      starts_at: string;
      status: string;
      recurring_rule_id: string | null;
      external_ref: string | null;
    }>((afterId) => {
      let query = admin
        .from('tenant_scheduled_visits')
        .select('id, customer_id, property_id, starts_at, status, recurring_rule_id, external_ref')
        .eq('tenant_id', tenantId)
        .neq('status', 'cancelled')
        .gte('starts_at', sinceIso)
        .order('id', { ascending: true })
        .limit(PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    });
    return rows.map((row) => ({
      visitId: row.id,
      customerId: row.customer_id,
      propertyId: row.property_id,
      startsAt: row.starts_at,
      externalRef: row.external_ref,
      recurringRuleId: row.recurring_rule_id,
      status: row.status,
    }));
  } catch (error) {
    if (error instanceof Error && /external_ref/i.test(error.message)) {
      return loadExistingVisitsWithoutImportColumns(admin, tenantId, sinceIso);
    }
    throw error;
  }
}

async function loadExistingVisitsWithoutImportColumns(
  admin: Admin,
  tenantId: string,
  sinceIso: string,
): Promise<ExistingScheduleVisit[]> {
  const rows = await loadPagedById<{
    id: string;
    customer_id: string;
    property_id: string | null;
    starts_at: string;
    status: string;
    recurring_rule_id: string | null;
  }>((afterId) => {
    let query = admin
      .from('tenant_scheduled_visits')
      .select('id, customer_id, property_id, starts_at, status, recurring_rule_id')
      .eq('tenant_id', tenantId)
      .neq('status', 'cancelled')
      .gte('starts_at', sinceIso)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  return rows.map((row) => ({
    visitId: row.id,
    customerId: row.customer_id,
    propertyId: row.property_id,
    startsAt: row.starts_at,
    externalRef: null,
    recurringRuleId: row.recurring_rule_id,
    status: row.status,
  }));
}

export async function loadExistingSeriesForScheduleImport(
  admin: Admin,
  tenantId: string,
): Promise<ExistingScheduleSeries[]> {
  try {
    const rows = await loadPagedById<{
      id: string;
      customer_id: string;
      property_id: string | null;
      rrule_definition: string;
      anchor_starts_at: string;
      is_active: boolean;
      external_ref: string | null;
      imported_at: string | null;
    }>((afterId) => {
      let query = admin
        .from('recurring_appointment_rules')
        .select(
          'id, customer_id, property_id, rrule_definition, anchor_starts_at, is_active, external_ref, imported_at',
        )
        .eq('tenant_id', tenantId)
        .order('id', { ascending: true })
        .limit(PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    });
    return rows.map((row) => ({
      ruleId: row.id,
      customerId: row.customer_id,
      propertyId: row.property_id,
      rruleDefinition: row.rrule_definition,
      anchorStartsAt: row.anchor_starts_at,
      externalRef: row.external_ref,
      importedAt: row.imported_at,
      isActive: row.is_active,
    }));
  } catch (error) {
    if (error instanceof Error && /external_ref|imported_at/i.test(error.message)) {
      return loadExistingSeriesWithoutImportColumns(admin, tenantId);
    }
    throw error;
  }
}

async function loadExistingSeriesWithoutImportColumns(
  admin: Admin,
  tenantId: string,
): Promise<ExistingScheduleSeries[]> {
  const rows = await loadPagedById<{
    id: string;
    customer_id: string;
    property_id: string | null;
    rrule_definition: string;
    anchor_starts_at: string;
    is_active: boolean;
  }>((afterId) => {
    let query = admin
      .from('recurring_appointment_rules')
      .select('id, customer_id, property_id, rrule_definition, anchor_starts_at, is_active')
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  return rows.map((row) => ({
    ruleId: row.id,
    customerId: row.customer_id,
    propertyId: row.property_id,
    rruleDefinition: row.rrule_definition,
    anchorStartsAt: row.anchor_starts_at,
    externalRef: null,
    importedAt: null,
    isActive: row.is_active,
  }));
}

export async function loadJobTypeDurations(
  admin: Admin,
  tenantId: string,
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const rows = await loadPagedById<{
    id: string;
    name: string | null;
    estimated_hours: number | null;
  }>((afterId) => {
    let query = admin
      .from('tenant_service_templates')
      .select('id, name, estimated_hours')
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  for (const row of rows) {
    const name = row.name?.trim().toLowerCase();
    const hours = Number(row.estimated_hours);
    if (!name || !Number.isFinite(hours) || hours <= 0) continue;
    map.set(name, Math.round(hours * 60));
  }
  return map;
}

export async function loadTenantTimeZone(admin: Admin, tenantId: string): Promise<string> {
  const { data } = await admin.from('tenants').select('timezone').eq('id', tenantId).maybeSingle();
  return data?.timezone?.trim() || 'America/New_York';
}
