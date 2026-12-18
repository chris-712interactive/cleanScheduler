import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { calendarDateKeyInTimeZone } from '@/lib/datetime/tenantCalendarDay';
import {
  customerHasAnyNameParts,
  formatCustomerDisplayName,
} from '@/lib/tenant/customerIdentityName';
import { formatPropertyAddressLine, formatVisitSiteLine } from '@/lib/tenant/formatPropertyAddress';
import {
  decryptPropertyAccessCodes,
  propertyAccessCodeReadError,
} from '@/lib/security/propertyAccessCodeCrypto';
import {
  formatPropertyAccessCodes,
  type PropertyAccessCodes,
} from '@/lib/tenant/propertyAccessCodes';
import { parseVisitChecklistItems } from '@/lib/visits/visitChecklist';
import { resolveLayeredVisitChecklist } from '@/lib/visits/visitChecklistState';
import {
  FIELD_OFFLINE_HORIZON_DAYS,
  FIELD_OFFLINE_SNAPSHOT_VERSION,
  type FieldOfflineChecklistItem,
  type FieldOfflineJob,
  type FieldOfflineSnapshot,
} from '@/lib/schedule/fieldOfflineCache';

type Admin = SupabaseClient<Database>;

const VISIT_SELECT = `
  id,
  title,
  starts_at,
  ends_at,
  status,
  notes,
  checked_in_at,
  customers (
    customer_identities (
      first_name,
      last_name,
      full_name,
      phone
    ),
    tenant_customer_profiles (
      field_notes
    ),
    tenant_customer_properties (
      id,
      is_primary,
      label,
      address_line1,
      address_line2,
      city,
      state,
      postal_code,
      community_name,
      site_notes,
      access_codes_ciphertext
    )
  ),
  tenant_customer_properties (
    id,
    label,
    address_line1,
    address_line2,
    city,
    state,
    postal_code,
    community_name,
    site_notes,
    access_codes_ciphertext
  ),
  tenant_quotes (
    title
  ),
  tenant_scheduled_visit_assignees (
    user_id
  )
`;

type PropertyRow = {
  id?: string;
  is_primary?: boolean;
  label?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  community_name?: string | null;
  site_notes?: string | null;
  access_codes_ciphertext?: string | null;
};

type VisitRow = {
  id: string;
  title: string | null;
  starts_at: string;
  ends_at: string;
  status: FieldOfflineJob['status'];
  notes: string | null;
  checked_in_at: string | null;
  customers: {
    customer_identities: {
      first_name: string | null;
      last_name: string | null;
      full_name: string | null;
      phone: string | null;
    } | null;
    tenant_customer_profiles: { field_notes: string | null } | null;
    tenant_customer_properties: PropertyRow[] | null;
  } | null;
  tenant_customer_properties: PropertyRow | null;
  tenant_quotes: { title: string | null } | null;
  tenant_scheduled_visit_assignees: { user_id: string }[] | null;
};

export function addCalendarDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
  return utc.toISOString().slice(0, 10);
}

/** Upcoming jobs whose start date falls in the next 14 tenant-local days, including today. */
export function fieldOfflineVisitInWindow(startsAt: string, timeZone: string, now: Date): boolean {
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) return false;
  const today = calendarDateKeyInTimeZone(timeZone, now);
  const end = addCalendarDays(today, FIELD_OFFLINE_HORIZON_DAYS);
  const key = calendarDateKeyInTimeZone(timeZone, start);
  return key >= today && key < end;
}

export function accessNotesFromCiphertext(input: {
  tenantId: string;
  propertyId: string | null | undefined;
  ciphertext: string | null | undefined;
  decrypt?: (tenantId: string, propertyId: string, payload: string) => PropertyAccessCodes;
}): string | null {
  const ciphertext = input.ciphertext?.trim() ?? '';
  const propertyId = input.propertyId?.trim() ?? '';
  if (!ciphertext || !propertyId) return null;
  try {
    const decrypt = input.decrypt ?? decryptPropertyAccessCodes;
    const codes = decrypt(input.tenantId, propertyId, ciphertext);
    return formatPropertyAccessCodes(codes);
  } catch {
    return propertyAccessCodeReadError();
  }
}

function propertyForVisit(row: VisitRow): PropertyRow | null {
  if (row.tenant_customer_properties) return row.tenant_customer_properties;
  const properties = row.customers?.tenant_customer_properties ?? [];
  return properties.find((property) => property.is_primary) ?? properties[0] ?? null;
}

export function mapFieldOfflineVisit(input: {
  row: VisitRow;
  tenantId: string;
  checklist: FieldOfflineChecklistItem[];
  decrypt?: (tenantId: string, propertyId: string, payload: string) => PropertyAccessCodes;
}): FieldOfflineJob {
  const identity = input.row.customers?.customer_identities;
  const customerName =
    identity && customerHasAnyNameParts(identity)
      ? formatCustomerDisplayName(identity)
      : 'Customer';
  const property = propertyForVisit(input.row);
  const address = formatPropertyAddressLine(property);
  const siteLine = formatVisitSiteLine(property?.label, address);
  return {
    id: input.row.id,
    startsAt: input.row.starts_at,
    endsAt: input.row.ends_at,
    status: input.row.status,
    checkedInAt: input.row.checked_in_at,
    customerName,
    serviceLabel:
      input.row.tenant_quotes?.title?.trim() || input.row.title?.trim() || 'Cleaning visit',
    siteLine,
    communityName: property?.community_name?.trim() || null,
    notes: input.row.notes?.trim() || null,
    customerFieldNotes: input.row.customers?.tenant_customer_profiles?.field_notes?.trim() || null,
    siteNotes: property?.site_notes?.trim() || null,
    accessNotes: accessNotesFromCiphertext({
      tenantId: input.tenantId,
      propertyId: property?.id,
      ciphertext: property?.access_codes_ciphertext,
      decrypt: input.decrypt,
    }),
    customerPhone: identity?.phone?.trim() || null,
    checklist: input.checklist,
  };
}

function missingChecklistTable(message: string): boolean {
  return (
    /tenant_visit_checklist_state/i.test(message) && /does not exist|schema cache/i.test(message)
  );
}

function missingAccessColumn(message: string): boolean {
  return /access_codes_ciphertext/i.test(message) && /does not exist|schema cache/i.test(message);
}

async function loadVisitRows(
  admin: Admin,
  tenantId: string,
  startIso: string,
  endIso: string,
): Promise<VisitRow[]> {
  const run = (select: string) =>
    admin
      .from('tenant_scheduled_visits')
      .select(select)
      .eq('tenant_id', tenantId)
      .gte('starts_at', startIso)
      .lte('starts_at', endIso)
      .order('starts_at', { ascending: true });

  const first = await run(VISIT_SELECT);
  if (!first.error) return (first.data ?? []) as unknown as VisitRow[];
  if (!missingAccessColumn(first.error.message)) {
    throw new Error(first.error.message);
  }
  const select = VISIT_SELECT.replace(/,?\s*access_codes_ciphertext/g, '');
  const second = await run(select);
  if (second.error) throw new Error(second.error.message);
  return (second.data ?? []) as unknown as VisitRow[];
}

async function loadSavedChecklists(
  admin: Admin,
  tenantId: string,
  visitIds: string[],
): Promise<Map<string, FieldOfflineChecklistItem[]>> {
  const saved = new Map<string, FieldOfflineChecklistItem[]>();
  if (visitIds.length === 0) return saved;
  const { data, error } = await admin
    .from('tenant_visit_checklist_state')
    .select('visit_id, items')
    .eq('tenant_id', tenantId)
    .in('visit_id', visitIds);
  if (error) {
    if (missingChecklistTable(error.message)) return saved;
    throw new Error(error.message);
  }
  for (const row of data ?? []) {
    saved.set(
      row.visit_id,
      parseVisitChecklistItems(row.items).map((item) => ({
        id: item.id,
        label: item.label,
        done: item.done,
      })),
    );
  }
  return saved;
}

async function fillMissingChecklists(
  visitIds: string[],
  saved: Map<string, FieldOfflineChecklistItem[]>,
  resolveChecklist: (visitId: string) => Promise<FieldOfflineChecklistItem[]>,
): Promise<void> {
  const missing = visitIds.filter((id) => !saved.has(id)).slice(0, 40);
  let cursor = 0;
  async function worker() {
    while (cursor < missing.length) {
      const visitId = missing[cursor];
      cursor += 1;
      if (!visitId) continue;
      saved.set(visitId, await resolveChecklist(visitId));
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
}

async function defaultResolveChecklist(
  admin: Admin,
  tenantId: string,
  visitId: string,
): Promise<FieldOfflineChecklistItem[]> {
  const resolved = await resolveLayeredVisitChecklist(admin, { tenantId, visitId });
  return resolved.items.map((item) => ({ id: item.id, label: item.label, done: false }));
}

/**
 * Read-only upcoming schedule for one cleaner. Does not insert checklist rows.
 * Returns null when the read fails so the schedule page still opens.
 */
export async function loadFieldOfflineSnapshot(params: {
  admin: Admin;
  tenantId: string;
  userId: string;
  timeZone: string;
  now?: Date;
  decrypt?: (tenantId: string, propertyId: string, payload: string) => PropertyAccessCodes;
  resolveChecklist?: (visitId: string) => Promise<FieldOfflineChecklistItem[]>;
}): Promise<FieldOfflineSnapshot | null> {
  if (!params.userId || !params.tenantId) return null;
  try {
    const now = params.now ?? new Date();
    const startIso = new Date(now.getTime() - 36 * 60 * 60 * 1000).toISOString();
    const endIso = new Date(
      now.getTime() + (FIELD_OFFLINE_HORIZON_DAYS + 2) * 24 * 60 * 60 * 1000,
    ).toISOString();
    const rows = await loadVisitRows(params.admin, params.tenantId, startIso, endIso);
    const mine = rows.filter((row) => {
      if (row.status === 'cancelled') return false;
      if (!fieldOfflineVisitInWindow(row.starts_at, params.timeZone, now)) return false;
      const assignees = row.tenant_scheduled_visit_assignees ?? [];
      return assignees.some((assignee) => assignee.user_id === params.userId);
    });
    const limited = mine.slice(0, 80);
    const saved = await loadSavedChecklists(
      params.admin,
      params.tenantId,
      limited.map((row) => row.id),
    );
    await fillMissingChecklists(
      limited.map((row) => row.id),
      saved,
      params.resolveChecklist ??
        ((visitId) => defaultResolveChecklist(params.admin, params.tenantId, visitId)),
    );
    return {
      version: FIELD_OFFLINE_SNAPSHOT_VERSION,
      tenantId: params.tenantId,
      userId: params.userId,
      timeZone: params.timeZone,
      syncedAt: now.toISOString(),
      jobs: limited.map((row) =>
        mapFieldOfflineVisit({
          row,
          tenantId: params.tenantId,
          checklist: saved.get(row.id) ?? [],
          decrypt: params.decrypt,
        }),
      ),
    };
  } catch (error) {
    console.error('[field offline snapshot]', error instanceof Error ? error.message : 'failed');
    return null;
  }
}
