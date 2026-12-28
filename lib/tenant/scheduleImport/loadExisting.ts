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

export async function loadExistingCustomersForScheduleImport(
  admin: Admin,
  tenantId: string,
): Promise<ExistingScheduleCustomer[]> {
  const records: ExistingScheduleCustomer[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await admin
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
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    for (const row of rows) {
      const identity = oneRecord(row.customer_identities as IdentityJoin | IdentityJoin[] | null);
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
        properties: properties.map((property) => ({
          propertyId: property.id,
          addressLine1: property.address_line1,
          postalCode: property.postal_code,
          isPrimary: Boolean(property.is_primary),
        })),
      });
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return records;
}

export async function loadExistingVisitsForScheduleImport(
  admin: Admin,
  tenantId: string,
): Promise<ExistingScheduleVisit[]> {
  const records: ExistingScheduleVisit[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await admin
      .from('tenant_scheduled_visits')
      .select('id, customer_id, property_id, starts_at, status, recurring_rule_id, external_ref')
      .eq('tenant_id', tenantId)
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      if (/external_ref/i.test(error.message)) {
        return loadExistingVisitsWithoutImportColumns(admin, tenantId);
      }
      throw new Error(error.message);
    }
    const rows = data ?? [];
    for (const row of rows) {
      records.push({
        visitId: row.id,
        customerId: row.customer_id,
        propertyId: row.property_id,
        startsAt: row.starts_at,
        externalRef: row.external_ref,
        recurringRuleId: row.recurring_rule_id,
        status: row.status,
      });
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return records;
}

async function loadExistingVisitsWithoutImportColumns(
  admin: Admin,
  tenantId: string,
): Promise<ExistingScheduleVisit[]> {
  const records: ExistingScheduleVisit[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await admin
      .from('tenant_scheduled_visits')
      .select('id, customer_id, property_id, starts_at, status, recurring_rule_id')
      .eq('tenant_id', tenantId)
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    for (const row of rows) {
      records.push({
        visitId: row.id,
        customerId: row.customer_id,
        propertyId: row.property_id,
        startsAt: row.starts_at,
        externalRef: null,
        recurringRuleId: row.recurring_rule_id,
        status: row.status,
      });
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return records;
}

export async function loadExistingSeriesForScheduleImport(
  admin: Admin,
  tenantId: string,
): Promise<ExistingScheduleSeries[]> {
  const records: ExistingScheduleSeries[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await admin
      .from('recurring_appointment_rules')
      .select(
        'id, customer_id, property_id, rrule_definition, anchor_starts_at, is_active, external_ref, imported_at',
      )
      .eq('tenant_id', tenantId)
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      if (/external_ref|imported_at/i.test(error.message)) {
        return loadExistingSeriesWithoutImportColumns(admin, tenantId);
      }
      throw new Error(error.message);
    }
    const rows = data ?? [];
    for (const row of rows) {
      records.push({
        ruleId: row.id,
        customerId: row.customer_id,
        propertyId: row.property_id,
        rruleDefinition: row.rrule_definition,
        anchorStartsAt: row.anchor_starts_at,
        externalRef: row.external_ref,
        importedAt: row.imported_at,
        isActive: row.is_active,
      });
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return records;
}

async function loadExistingSeriesWithoutImportColumns(
  admin: Admin,
  tenantId: string,
): Promise<ExistingScheduleSeries[]> {
  const records: ExistingScheduleSeries[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await admin
      .from('recurring_appointment_rules')
      .select('id, customer_id, property_id, rrule_definition, anchor_starts_at, is_active')
      .eq('tenant_id', tenantId)
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    for (const row of rows) {
      records.push({
        ruleId: row.id,
        customerId: row.customer_id,
        propertyId: row.property_id,
        rruleDefinition: row.rrule_definition,
        anchorStartsAt: row.anchor_starts_at,
        externalRef: null,
        importedAt: null,
        isActive: row.is_active,
      });
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return records;
}

export async function loadJobTypeDurations(
  admin: Admin,
  tenantId: string,
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const { data, error } = await admin
    .from('tenant_service_templates')
    .select('name, estimated_hours')
    .eq('tenant_id', tenantId);
  if (error || !data) return map;
  for (const row of data) {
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
