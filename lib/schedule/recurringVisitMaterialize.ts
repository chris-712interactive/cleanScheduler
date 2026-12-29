import { DEFAULT_TENANT_TIMEZONE } from '@/lib/datetime/formatInTimeZone';
import { calendarDateKeyInTimeZone } from '@/lib/datetime/tenantCalendarDay';
import { readSavedCrewsGate } from '@/lib/crews/savedCrewGate';
import { createAdminClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/database.types';
import { recurringOccurrencesToInsert } from '@/lib/schedule/recurringOccurrencePlan';
import { loadActiveSavedCrewUserIds } from '@/lib/schedule/seriesSavedCrew';
import {
  importedAssigneesForRule,
  type ImportedAssigneeCache,
} from '@/lib/tenant/employeeImport/assignImportedVisits';

type RuleRow = Database['public']['Tables']['recurring_appointment_rules']['Row'];
type Admin = ReturnType<typeof createAdminClient>;

/** PostgREST `max_rows` is 1000. Page every list read at that size. */
export const RECURRING_MATERIALIZE_PAGE_SIZE = 1000;
const IN_FILTER_CHUNK = 100;
const VISIT_INSERT_CHUNK = 50;

type VisitStartRow = { recurring_rule_id: string | null; starts_at: string };
type SkipStartRow = { recurring_rule_id: string; starts_at: string };
type InsertedVisitRow = { id: string; starts_at: string };

/**
 * Materializes `tenant_scheduled_visits` for every active recurring rule into
 * the next `horizon_days` window. Occurrences expand in the tenant timezone so
 * the wall clock stays fixed across DST, then are stored as UTC. Inserts only.
 * A visit or skip already saved for that occurrence, including one stored on
 * the old UTC grid, is left unchanged and is not inserted again. Idempotent per
 * (recurring_rule_id, starts_at). Does not email. A series create, change, or
 * cancel sends one customer summary from the office action. Each generated
 * occurrence stays silent. When the series stores a saved crew and that
 * feature is enabled, each new visit copies the crew's current active members.
 *
 * Active rules use keyset paging on `id` and stop only on an empty page, so a
 * server row limit below {@link RECURRING_MATERIALIZE_PAGE_SIZE} cannot truncate
 * the run. Tenant timezones, visits, and skips are read in pages of that size
 * ordered by `id`. Related reads and inserts for a page of rules are batched.
 * A unique conflict falls back to one insert at a time so a duplicate does not
 * drop the rest of that series.
 */
export async function materializeRecurringVisitsForAllTenants(): Promise<{
  rules: number;
  inserted: number;
  skippedDuplicates: number;
  errors: string[];
}> {
  return materializeRecurringVisitRules();
}

/** Generate visits for the imported series only. Scoped to one tenant and the given rule ids. */
export async function materializeRecurringVisitsForRuleIds(
  tenantId: string,
  ruleIds: string[],
): Promise<{
  rules: number;
  inserted: number;
  skippedDuplicates: number;
  errors: string[];
}> {
  const ids = [...new Set(ruleIds.map((id) => id.trim()).filter(Boolean))];
  if (!tenantId.trim() || ids.length === 0) {
    return { rules: 0, inserted: 0, skippedDuplicates: 0, errors: [] };
  }
  return materializeRecurringVisitRules({ tenantId, ruleIds: ids });
}

async function materializeRecurringVisitRules(scope?: {
  tenantId: string;
  ruleIds: string[];
}): Promise<{
  rules: number;
  inserted: number;
  skippedDuplicates: number;
  errors: string[];
}> {
  const admin = createAdminClient();
  const errors: string[] = [];
  let inserted = 0;
  let skippedDuplicates = 0;
  let ruleCount = 0;

  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const savedCrewEnabledByTenant = new Map<string, boolean>();
  const timeZoneByTenant = new Map<string, string>();
  const crewAssigneesByKey = new Map<string, string[]>();
  const importedAssigneeCache: ImportedAssigneeCache = new Map();
  const idChunks = scope ? chunk(scope.ruleIds, IN_FILTER_CHUNK) : [null];

  for (const idChunk of idChunks) {
    let afterId: string | null = null;
    for (;;) {
      let query = admin
        .from('recurring_appointment_rules')
        .select('*')
        .eq('is_active', true)
        .order('id', { ascending: true })
        .limit(RECURRING_MATERIALIZE_PAGE_SIZE);
      if (scope) query = query.eq('tenant_id', scope.tenantId);
      if (idChunk) query = query.in('id', idChunk);
      if (afterId) query = query.gt('id', afterId);
      const { data, error } = await query;
      if (error) {
        throw new Error(error.message);
      }
      const ruleRows = (data ?? []) as RuleRow[];
      if (ruleRows.length === 0) break;
      afterId = ruleRows[ruleRows.length - 1]!.id;
      ruleCount += ruleRows.length;

      await loadMissingTenantTimeZones(admin, ruleRows, timeZoneByTenant);
      const related = await loadRelatedStarts(admin, ruleRows, from);
      const occupied = await loadOccupiedImportedOneOffDates(admin, ruleRows, timeZoneByTenant);

      for (const raw of ruleRows) {
        try {
          const result = await materializeOneRule({
            admin,
            raw,
            from,
            timeZoneByTenant,
            savedCrewEnabledByTenant,
            crewAssigneesByKey,
            importedAssigneeCache,
            existingStartsAt: related.visits.get(raw.id) ?? [],
            skippedStartsAt: related.skips.get(raw.id) ?? [],
            relatedError: related.errors.get(raw.id),
            occupiedDates: occupied.keys,
            occupiedError: occupied.error,
            errors,
          });
          inserted += result.inserted;
          skippedDuplicates += result.skippedDuplicates;
        } catch (e) {
          errors.push(`${raw.id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
  }

  return { rules: ruleCount, inserted, skippedDuplicates, errors };
}

async function loadMissingTenantTimeZones(
  admin: Admin,
  rules: RuleRow[],
  timeZoneByTenant: Map<string, string>,
): Promise<void> {
  const missing = [...new Set(rules.map((rule) => rule.tenant_id))].filter(
    (tenantId) => !timeZoneByTenant.has(tenantId),
  );
  for (const tenantIds of chunk(missing, IN_FILTER_CHUNK)) {
    const tenants = await fetchPagedRows<{ id: string; timezone: string | null }>((from, to) =>
      admin
        .from('tenants')
        .select('id, timezone')
        .in('id', tenantIds)
        .order('id', { ascending: true })
        .range(from, to),
    );
    for (const tenant of tenants) {
      const zone = tenant.timezone?.trim();
      if (zone) timeZoneByTenant.set(tenant.id, zone);
    }
  }
}

async function loadRelatedStarts(
  admin: Admin,
  rules: RuleRow[],
  from: Date,
): Promise<{
  visits: Map<string, string[]>;
  skips: Map<string, string[]>;
  errors: Map<string, string>;
}> {
  const visits = new Map<string, string[]>();
  const skips = new Map<string, string[]>();
  const errors = new Map<string, string>();
  if (rules.length === 0) return { visits, skips, errors };

  const window = unionWindow(rules, from);
  const ruleIds = rules.map((rule) => rule.id);

  try {
    for (const ids of chunk(ruleIds, IN_FILTER_CHUNK)) {
      const visitRows = await fetchPagedRows<VisitStartRow>((pageFrom, pageTo) =>
        admin
          .from('tenant_scheduled_visits')
          .select('recurring_rule_id, starts_at')
          .in('recurring_rule_id', ids)
          .gte('starts_at', window.windowStart)
          .lte('starts_at', window.windowEnd)
          .order('id', { ascending: true })
          .range(pageFrom, pageTo),
      );
      for (const row of visitRows) {
        if (!row.recurring_rule_id) continue;
        pushStart(visits, row.recurring_rule_id, row.starts_at);
      }

      const skipRows = await fetchPagedRows<SkipStartRow>((pageFrom, pageTo) =>
        admin
          .from('recurring_appointment_occurrence_skips')
          .select('recurring_rule_id, starts_at')
          .in('recurring_rule_id', ids)
          .gte('starts_at', window.windowStart)
          .lte('starts_at', window.windowEnd)
          .order('id', { ascending: true })
          .range(pageFrom, pageTo),
      );
      for (const row of skipRows) {
        pushStart(skips, row.recurring_rule_id, row.starts_at);
      }
    }
    return { visits, skips, errors };
  } catch {
    visits.clear();
    skips.clear();
    for (const rule of rules) {
      const loaded = await loadRelatedStartsForRule(admin, rule, from);
      if (loaded.error) {
        errors.set(rule.id, loaded.error);
        continue;
      }
      visits.set(rule.id, loaded.visits);
      skips.set(rule.id, loaded.skips);
    }
    return { visits, skips, errors };
  }
}

async function loadRelatedStartsForRule(
  admin: Admin,
  rule: RuleRow,
  from: Date,
): Promise<{ visits: string[]; skips: string[]; error?: string }> {
  const window = ruleWindow(rule, from);
  try {
    const [visitRows, skipRows] = await Promise.all([
      fetchPagedRows<{ starts_at: string }>((pageFrom, pageTo) =>
        admin
          .from('tenant_scheduled_visits')
          .select('starts_at')
          .eq('tenant_id', rule.tenant_id)
          .eq('recurring_rule_id', rule.id)
          .gte('starts_at', window.windowStart)
          .lte('starts_at', window.windowEnd)
          .order('id', { ascending: true })
          .range(pageFrom, pageTo),
      ),
      fetchPagedRows<{ starts_at: string }>((pageFrom, pageTo) =>
        admin
          .from('recurring_appointment_occurrence_skips')
          .select('starts_at')
          .eq('recurring_rule_id', rule.id)
          .gte('starts_at', window.windowStart)
          .lte('starts_at', window.windowEnd)
          .order('id', { ascending: true })
          .range(pageFrom, pageTo),
      ),
    ]);
    return {
      visits: visitRows.map((row) => row.starts_at),
      skips: skipRows.map((row) => row.starts_at),
    };
  } catch (e) {
    return {
      visits: [],
      skips: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

async function materializeOneRule(params: {
  admin: Admin;
  raw: RuleRow;
  from: Date;
  timeZoneByTenant: Map<string, string>;
  savedCrewEnabledByTenant: Map<string, boolean>;
  crewAssigneesByKey: Map<string, string[]>;
  importedAssigneeCache: ImportedAssigneeCache;
  existingStartsAt: string[];
  skippedStartsAt: string[];
  relatedError?: string;
  occupiedDates: Set<string>;
  occupiedError?: string;
  errors: string[];
}): Promise<{ inserted: number; skippedDuplicates: number }> {
  const { raw, from, errors } = params;
  if (params.relatedError) {
    errors.push(`${raw.id}: ${params.relatedError}`);
    return { inserted: 0, skippedDuplicates: 0 };
  }

  const anchor = new Date(raw.anchor_starts_at);
  const def = raw.rrule_definition.trim();
  if (!def) {
    errors.push(`${raw.id}: empty rrule_definition`);
    return { inserted: 0, skippedDuplicates: 0 };
  }

  const window = ruleWindow(raw, from);
  const timeZone = params.timeZoneByTenant.get(raw.tenant_id) ?? DEFAULT_TENANT_TIMEZONE;
  const existingStartsAt = params.existingStartsAt.filter((startsAt) =>
    inWindow(startsAt, window.windowStart, window.windowEnd),
  );
  const skippedStartsAt = params.skippedStartsAt.filter((startsAt) =>
    inWindow(startsAt, window.windowStart, window.windowEnd),
  );
  const plan = recurringOccurrencesToInsert({
    rruleDefinition: def,
    anchorStartsAt: anchor.toISOString(),
    timeZone,
    from,
    until: window.until,
    existingStartsAt,
    skippedStartsAt,
  });

  const importedAt = 'imported_at' in raw ? raw.imported_at : null;
  if (importedAt && params.occupiedError) {
    errors.push(`${raw.id}: ${params.occupiedError}`);
    return { inserted: 0, skippedDuplicates: 0 };
  }
  const occupiedDates = importedAt ? params.occupiedDates : new Set<string>();
  const insertStartsAt = plan.insertStartsAt.filter((startsAt) => {
    if (occupiedDates.size === 0) return true;
    const key = `${raw.customer_id}|${raw.property_id ?? ''}|${calendarDateKeyInTimeZone(timeZone, new Date(startsAt))}`;
    return !occupiedDates.has(key);
  });
  const skippedOccupied = plan.insertStartsAt.length - insertStartsAt.length;

  const durMs = (raw.visit_duration_minutes ?? 120) * 60 * 1000;
  const crewAssignees = await savedCrewAssigneesForRule(
    params.admin,
    raw,
    params.savedCrewEnabledByTenant,
    params.crewAssigneesByKey,
    errors,
  );
  const importedAssignees =
    crewAssignees.length > 0
      ? []
      : await importedAssigneesForRule(
          params.admin,
          {
            tenant_id: raw.tenant_id,
            imported_roster_ids:
              'imported_roster_ids' in raw ? (raw.imported_roster_ids ?? null) : null,
            imported_assignee_user_ids:
              'imported_assignee_user_ids' in raw ? (raw.imported_assignee_user_ids ?? null) : null,
          },
          params.importedAssigneeCache,
        );
  const assigneeUserIds = crewAssignees.length > 0 ? crewAssignees : importedAssignees;

  let inserted = 0;
  let skippedDuplicates = plan.skippedDuplicates + skippedOccupied;
  const pending = insertStartsAt.map((startsAt) =>
    visitInsertRow(raw, startsAt, durMs, assigneeUserIds),
  );

  for (const batch of chunk(pending, VISIT_INSERT_CHUNK)) {
    const batchResult = await insertVisitBatch(
      params.admin,
      raw.id,
      batch,
      assigneeUserIds,
      errors,
    );
    inserted += batchResult.inserted;
    skippedDuplicates += batchResult.skippedDuplicates;
  }

  return { inserted, skippedDuplicates };
}

function visitInsertRow(
  raw: RuleRow,
  startsAt: string,
  durMs: number,
  assigneeUserIds: string[],
): Database['public']['Tables']['tenant_scheduled_visits']['Insert'] {
  const endsAt = new Date(new Date(startsAt).getTime() + durMs).toISOString();
  return {
    tenant_id: raw.tenant_id,
    customer_id: raw.customer_id,
    property_id: raw.property_id,
    quote_id: raw.quote_id ?? null,
    expected_amount_cents: raw.expected_amount_cents ?? null,
    title: raw.title?.trim() || 'Recurring visit',
    starts_at: startsAt,
    ends_at: endsAt,
    status: 'scheduled',
    notes: importedNotes(raw) ?? 'Generated from recurring rule',
    recurring_rule_id: raw.id,
    ...(assigneeUserIds.length > 0 ? { staffing_status: 'assigned' as const } : {}),
    ...importedVisitMarkers(raw),
    ...importedCleanerMarkers(raw, assigneeUserIds.length > 0),
  };
}

function importedCleanerMarkers(
  raw: RuleRow,
  assigned: boolean,
): Partial<Database['public']['Tables']['tenant_scheduled_visits']['Insert']> {
  if (!('imported_cleaner_value' in raw) && !('imported_employee_ids' in raw)) return {};
  return {
    imported_cleaner_value: 'imported_cleaner_value' in raw ? raw.imported_cleaner_value : null,
    imported_employee_ids: 'imported_employee_ids' in raw ? raw.imported_employee_ids : null,
    imported_cleaner_conflict:
      'imported_cleaner_conflict' in raw ? Boolean(raw.imported_cleaner_conflict) : false,
    imported_roster_ids: 'imported_roster_ids' in raw ? raw.imported_roster_ids : null,
    imported_assignee_user_ids:
      'imported_assignee_user_ids' in raw ? raw.imported_assignee_user_ids : null,
    ...(assigned ? { imported_assignment_applied_at: new Date().toISOString() } : {}),
  };
}

function importedNotes(raw: RuleRow): string | null {
  if (!('import_notes' in raw)) return null;
  const notes = raw.import_notes?.trim();
  return notes || null;
}

function importedVisitMarkers(
  raw: RuleRow,
): Partial<Database['public']['Tables']['tenant_scheduled_visits']['Insert']> {
  if (!('imported_at' in raw) && !('visit_reminders_enabled' in raw)) return {};
  const importedAt = 'imported_at' in raw ? raw.imported_at : null;
  const reminders = 'visit_reminders_enabled' in raw ? raw.visit_reminders_enabled !== false : true;
  return {
    ...(importedAt ? { imported_at: importedAt } : {}),
    visit_reminders_enabled: importedAt ? reminders : true,
  };
}

async function loadOccupiedImportedOneOffDates(
  admin: Admin,
  rules: RuleRow[],
  timeZoneByTenant: Map<string, string>,
): Promise<{ keys: Set<string>; error?: string }> {
  const imported = rules.filter((rule) => 'imported_at' in rule && rule.imported_at);
  if (imported.length === 0) return { keys: new Set() };
  const from = new Date();
  const window = unionWindow(imported, from);
  const customerIds = [...new Set(imported.map((rule) => rule.customer_id))];
  const tenantIds = [...new Set(imported.map((rule) => rule.tenant_id))];
  try {
    const keys = new Set<string>();
    for (const tenantChunk of chunk(tenantIds, IN_FILTER_CHUNK)) {
      for (const customerChunk of chunk(customerIds, IN_FILTER_CHUNK)) {
        const rows = await fetchPagedRows<{
          tenant_id: string;
          customer_id: string;
          property_id: string | null;
          starts_at: string;
          status: string;
          imported_at: string | null;
          recurring_rule_id: string | null;
        }>((pageFrom, pageTo) =>
          admin
            .from('tenant_scheduled_visits')
            .select(
              'tenant_id, customer_id, property_id, starts_at, status, imported_at, recurring_rule_id',
            )
            .in('tenant_id', tenantChunk)
            .in('customer_id', customerChunk)
            .is('recurring_rule_id', null)
            .not('imported_at', 'is', null)
            .gte('starts_at', window.windowStart)
            .lte('starts_at', window.windowEnd)
            .order('id', { ascending: true })
            .range(pageFrom, pageTo),
        );
        for (const row of rows) {
          if (row.status === 'cancelled') continue;
          if (!row.imported_at || row.recurring_rule_id) continue;
          const timeZone = timeZoneByTenant.get(row.tenant_id) ?? DEFAULT_TENANT_TIMEZONE;
          keys.add(
            `${row.customer_id}|${row.property_id ?? ''}|${calendarDateKeyInTimeZone(timeZone, new Date(row.starts_at))}`,
          );
        }
      }
    }
    return { keys };
  } catch (e) {
    return {
      keys: new Set(),
      error: e instanceof Error ? e.message : 'Could not load imported one-off visits.',
    };
  }
}

async function insertVisitBatch(
  admin: Admin,
  ruleId: string,
  rows: Database['public']['Tables']['tenant_scheduled_visits']['Insert'][],
  assigneeUserIds: string[],
  errors: string[],
): Promise<{ inserted: number; skippedDuplicates: number }> {
  if (rows.length === 0) return { inserted: 0, skippedDuplicates: 0 };

  const { data, error } = await admin
    .from('tenant_scheduled_visits')
    .insert(rows)
    .select('id, starts_at');

  if (!error && data && data.length > 0) {
    await insertAssigneesForVisits(
      admin,
      ruleId,
      data as InsertedVisitRow[],
      assigneeUserIds,
      errors,
    );
    return { inserted: data.length, skippedDuplicates: 0 };
  }

  let inserted = 0;
  let skippedDuplicates = 0;
  for (const row of rows) {
    const one = await insertOneVisit(admin, ruleId, row, assigneeUserIds, errors);
    inserted += one.inserted;
    skippedDuplicates += one.skippedDuplicates;
  }
  return { inserted, skippedDuplicates };
}

async function insertOneVisit(
  admin: Admin,
  ruleId: string,
  row: Database['public']['Tables']['tenant_scheduled_visits']['Insert'],
  assigneeUserIds: string[],
  errors: string[],
): Promise<{ inserted: number; skippedDuplicates: number }> {
  const startsAt = String(row.starts_at);
  const { data: insertedVisit, error: insErr } = await admin
    .from('tenant_scheduled_visits')
    .insert(row)
    .select('id')
    .maybeSingle();

  if (insErr?.code === '23505') {
    return { inserted: 0, skippedDuplicates: 1 };
  }
  if (insErr || !insertedVisit) {
    errors.push(`${ruleId} @ ${startsAt}: ${insErr?.message ?? 'Could not save the visit.'}`);
    return { inserted: 0, skippedDuplicates: 0 };
  }
  if (assigneeUserIds.length > 0) {
    const { error: assigneeError } = await admin
      .from('tenant_scheduled_visit_assignees')
      .insert(assigneeUserIds.map((user_id) => ({ visit_id: insertedVisit.id, user_id })));
    if (assigneeError) {
      errors.push(`${ruleId} @ ${startsAt}: ${assigneeError.message}`);
    }
  }
  return { inserted: 1, skippedDuplicates: 0 };
}

async function insertAssigneesForVisits(
  admin: Admin,
  ruleId: string,
  visits: InsertedVisitRow[],
  assigneeUserIds: string[],
  errors: string[],
): Promise<void> {
  if (assigneeUserIds.length === 0 || visits.length === 0) return;
  const rows = visits.flatMap((visit) =>
    assigneeUserIds.map((user_id) => ({ visit_id: visit.id, user_id })),
  );
  const { error } = await admin.from('tenant_scheduled_visit_assignees').insert(rows);
  if (!error) return;

  for (const visit of visits) {
    const { error: assigneeError } = await admin
      .from('tenant_scheduled_visit_assignees')
      .insert(assigneeUserIds.map((user_id) => ({ visit_id: visit.id, user_id })));
    if (assigneeError) {
      errors.push(`${ruleId} @ ${visit.starts_at}: ${assigneeError.message}`);
    }
  }
}

async function savedCrewAssigneesForRule(
  admin: Admin,
  rule: RuleRow,
  savedCrewEnabledByTenant: Map<string, boolean>,
  crewAssigneesByKey: Map<string, string[]>,
  errors: string[],
): Promise<string[]> {
  const crewId = rule.saved_crew_id;
  if (!crewId) return [];

  let enabled = savedCrewEnabledByTenant.get(rule.tenant_id);
  if (enabled === undefined) {
    const gate = await readSavedCrewsGate(admin, rule.tenant_id);
    enabled = gate.enabled;
    savedCrewEnabledByTenant.set(rule.tenant_id, enabled);
  }
  if (!enabled) return [];

  const cacheKey = `${rule.tenant_id}:${crewId}`;
  const cached = crewAssigneesByKey.get(cacheKey);
  if (cached) return cached;

  const loaded = await loadActiveSavedCrewUserIds(admin, rule.tenant_id, crewId);
  if (!loaded.ok) {
    if (!loaded.skip) errors.push(`${rule.id}: ${loaded.error}`);
    return [];
  }
  crewAssigneesByKey.set(cacheKey, loaded.userIds);
  return loaded.userIds;
}

function ruleWindow(
  rule: RuleRow,
  from: Date,
): { until: Date; windowStart: string; windowEnd: string } {
  const horizon = Math.min(120, Math.max(1, rule.horizon_days ?? 60));
  const until = new Date(from.getTime());
  until.setUTCDate(until.getUTCDate() + horizon);
  return {
    until,
    windowStart: new Date(from.getTime() - 2 * 86_400_000).toISOString(),
    windowEnd: new Date(until.getTime() + 2 * 86_400_000).toISOString(),
  };
}

function unionWindow(rules: RuleRow[], from: Date): { windowStart: string; windowEnd: string } {
  let windowStart = ruleWindow(rules[0]!, from).windowStart;
  let windowEnd = ruleWindow(rules[0]!, from).windowEnd;
  for (const rule of rules) {
    const window = ruleWindow(rule, from);
    if (window.windowStart < windowStart) windowStart = window.windowStart;
    if (window.windowEnd > windowEnd) windowEnd = window.windowEnd;
  }
  return { windowStart, windowEnd };
}

function inWindow(startsAt: string, windowStart: string, windowEnd: string): boolean {
  const startMs = Date.parse(startsAt);
  const fromMs = Date.parse(windowStart);
  const toMs = Date.parse(windowEnd);
  if (![startMs, fromMs, toMs].every(Number.isFinite)) return false;
  return startMs >= fromMs && startMs <= toMs;
}

function pushStart(map: Map<string, string[]>, ruleId: string, startsAt: string): void {
  const list = map.get(ruleId);
  if (list) list.push(startsAt);
  else map.set(ruleId, [startsAt]);
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  if (items.length === 0) return [];
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size) as T[]);
  }
  return groups;
}

async function fetchPagedRows<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await fetchPage(from, from + RECURRING_MATERIALIZE_PAGE_SIZE - 1);
    if (error) {
      throw new Error(error.message);
    }
    const page = data ?? [];
    rows.push(...page);
    if (page.length < RECURRING_MATERIALIZE_PAGE_SIZE) break;
    from += RECURRING_MATERIALIZE_PAGE_SIZE;
  }
  return rows;
}
