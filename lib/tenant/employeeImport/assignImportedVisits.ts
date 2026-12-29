import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { readSavedCrewsGate } from '@/lib/crews/savedCrewGate';
import { canBeScheduledAsCrew } from '@/lib/tenant/employeePermissions';
import type { TenantRole } from '@/lib/auth/types';
import { loadEmployeeImportDirectory } from '@/lib/tenant/employeeImport/loadExisting';
import { matchCleanerValue, type SavedCrewMatch } from '@/lib/tenant/employeeImport/matchCleaners';
import {
  importedCleanerNoteValue,
  normalizePersonName,
  parseImportedEmployeeIds,
  splitCleanerValue,
} from '@/lib/tenant/employeeImport/names';
import {
  EMPLOYEE_IMPORT_MIGRATION_MESSAGE,
  isMissingEmployeeImportSchema,
} from '@/lib/tenant/employeeImport/schema';
import type {
  CleanerReviewCommitResult,
  CleanerReviewPreview,
  CleanerReviewRow,
} from '@/lib/tenant/employeeImport/types';

type Admin = SupabaseClient<Database>;
const PAGE_SIZE = 1000;

type VisitRow = {
  id: string;
  starts_at: string;
  status: string;
  notes: string | null;
  imported_at: string | null;
  imported_cleaner_value: string | null;
  imported_employee_ids: string | null;
  imported_cleaner_conflict: boolean | null;
  imported_roster_ids: string[] | null;
  imported_assignee_user_ids: string[] | null;
  imported_assignment_applied_at: string | null;
  recurring_rule_id: string | null;
};

type SeriesRow = {
  id: string;
  import_notes: string | null;
  imported_at: string | null;
  imported_cleaner_value: string | null;
  imported_employee_ids: string | null;
  imported_cleaner_conflict: boolean | null;
  imported_roster_ids: string[] | null;
  imported_assignee_user_ids: string[] | null;
  imported_assignment_applied_at: string | null;
};

async function loadPaged<T extends { id: string }>(
  fetchPage: (
    afterId: string | null,
  ) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>,
): Promise<{ rows: T[]; missing: boolean }> {
  const rows: T[] = [];
  let afterId: string | null = null;
  for (;;) {
    const { data, error } = await fetchPage(afterId);
    if (error) {
      if (isMissingEmployeeImportSchema(error)) return { rows: [], missing: true };
      throw new Error(error.message);
    }
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    afterId = page[page.length - 1]!.id;
  }
  return { rows, missing: false };
}

function cleanerValueForVisit(row: VisitRow): { value: string | null; fromNote: boolean } {
  if (row.imported_cleaner_value?.trim()) {
    return { value: row.imported_cleaner_value.trim(), fromNote: false };
  }
  const note = importedCleanerNoteValue(row.notes);
  return { value: note, fromNote: Boolean(note) };
}

function cleanerValueForSeries(row: SeriesRow): { value: string | null; fromNote: boolean } {
  if (row.imported_cleaner_value?.trim()) {
    return { value: row.imported_cleaner_value.trim(), fromNote: false };
  }
  const note = importedCleanerNoteValue(row.import_notes);
  return { value: note, fromNote: Boolean(note) };
}

async function loadSavedCrews(admin: Admin, tenantId: string): Promise<SavedCrewMatch[]> {
  const gate = await readSavedCrewsGate(admin, tenantId);
  if (!gate.enabled) return [];
  const crews = await loadPaged<{ id: string; name: string; is_active: boolean }>((afterId) => {
    let query = admin
      .from('tenant_crews')
      .select('id, name, is_active')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  const members: Array<{ crew_id: string; membership_id: string }> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await admin
      .from('tenant_crew_members')
      .select('crew_id, membership_id')
      .eq('tenant_id', tenantId)
      .order('crew_id', { ascending: true })
      .order('membership_id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (page.error) break;
    members.push(...(page.data ?? []));
    if ((page.data ?? []).length < PAGE_SIZE) break;
  }
  const activeMembers = await loadPaged<{ id: string; user_id: string }>((afterId) => {
    let query = admin
      .from('tenant_memberships')
      .select('id, user_id')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  const userByMembership = new Map(activeMembers.rows.map((row) => [row.id, row.user_id]));
  return crews.rows.map((crew) => ({
    id: crew.id,
    name: crew.name,
    memberUserIds: members
      .filter((row) => row.crew_id === crew.id && userByMembership.has(row.membership_id))
      .map((row) => userByMembership.get(row.membership_id)!)
      .filter(Boolean),
  }));
}

function schedulableUserIds(
  userIds: string[],
  members: Array<{ userId: string; isActive: boolean; role: string }>,
): string[] {
  const allowed = new Set(
    members
      .filter((row) => row.isActive && canBeScheduledAsCrew(row.role as TenantRole))
      .map((row) => row.userId),
  );
  return [...new Set(userIds.filter((id) => allowed.has(id)))];
}

async function loadAssignedVisitIds(admin: Admin, visitIds: string[]): Promise<Set<string>> {
  const assigned = new Set<string>();
  for (let index = 0; index < visitIds.length; index += 100) {
    const chunk = visitIds.slice(index, index + 100);
    let afterVisit: string | null = null;
    let afterUser: string | null = null;
    for (;;) {
      let query = admin
        .from('tenant_scheduled_visit_assignees')
        .select('visit_id, user_id')
        .in('visit_id', chunk)
        .order('visit_id', { ascending: true })
        .order('user_id', { ascending: true })
        .limit(PAGE_SIZE);
      if (afterVisit && afterUser) {
        query = query.or(
          `visit_id.gt.${afterVisit},and(visit_id.eq.${afterVisit},user_id.gt.${afterUser})`,
        );
      }
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      const page = data ?? [];
      for (const row of page) assigned.add(row.visit_id);
      if (page.length < PAGE_SIZE) break;
      afterVisit = page[page.length - 1]!.visit_id;
      afterUser = page[page.length - 1]!.user_id;
    }
  }
  return assigned;
}

async function markAssignmentApplied(
  admin: Admin,
  tenantId: string,
  visitId: string,
): Promise<void> {
  await admin
    .from('tenant_scheduled_visits')
    .update({ imported_assignment_applied_at: new Date().toISOString() })
    .eq('id', visitId)
    .eq('tenant_id', tenantId);
}

export async function previewImportedCleanerReview(
  admin: Admin,
  tenantId: string,
  canAssign: boolean,
): Promise<CleanerReviewPreview | { ok: false; error: string }> {
  const directory = await loadEmployeeImportDirectory(admin, tenantId);
  if (!directory.schemaReady) return { ok: false, error: EMPLOYEE_IMPORT_MIGRATION_MESSAGE };

  const visits = await loadPaged<VisitRow>((afterId) => {
    let query = admin
      .from('tenant_scheduled_visits')
      .select(
        'id, starts_at, status, notes, imported_at, imported_cleaner_value, imported_employee_ids, imported_cleaner_conflict, imported_roster_ids, imported_assignee_user_ids, imported_assignment_applied_at, recurring_rule_id',
      )
      .eq('tenant_id', tenantId)
      .eq('status', 'scheduled')
      .gte('starts_at', new Date().toISOString())
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  if (visits.missing) return { ok: false, error: EMPLOYEE_IMPORT_MIGRATION_MESSAGE };

  const series = await loadPaged<SeriesRow>((afterId) => {
    let query = admin
      .from('recurring_appointment_rules')
      .select(
        'id, import_notes, imported_at, imported_cleaner_value, imported_employee_ids, imported_cleaner_conflict, imported_roster_ids, imported_assignee_user_ids, imported_assignment_applied_at',
      )
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });

  const crews = await loadSavedCrews(admin, tenantId);
  const grouped = new Map<
    string,
    {
      cleanerValue: string;
      visitCount: number;
      seriesCount: number;
      ids: Set<string>;
      fromNote: boolean;
      conflict: boolean;
    }
  >();

  for (const visit of visits.rows) {
    if (visit.imported_assignment_applied_at) continue;
    const cleaner = cleanerValueForVisit(visit);
    if (!cleaner.value) continue;
    const key = normalizePersonName(cleaner.value);
    const current = grouped.get(key) ?? {
      cleanerValue: cleaner.value,
      visitCount: 0,
      seriesCount: 0,
      ids: new Set<string>(),
      fromNote: cleaner.fromNote,
      conflict: Boolean(visit.imported_cleaner_conflict),
    };
    current.visitCount += 1;
    current.fromNote = current.fromNote || cleaner.fromNote;
    for (const id of parseImportedEmployeeIds(visit.imported_employee_ids)) current.ids.add(id);
    grouped.set(key, current);
  }
  for (const rule of series.rows) {
    if (rule.imported_assignment_applied_at) continue;
    const cleaner = cleanerValueForSeries(rule);
    if (!cleaner.value) continue;
    const key = normalizePersonName(cleaner.value);
    const current = grouped.get(key) ?? {
      cleanerValue: cleaner.value,
      visitCount: 0,
      seriesCount: 0,
      ids: new Set<string>(),
      fromNote: cleaner.fromNote,
      conflict: Boolean(rule.imported_cleaner_conflict),
    };
    current.seriesCount += 1;
    current.fromNote = current.fromNote || cleaner.fromNote;
    current.conflict = current.conflict || Boolean(rule.imported_cleaner_conflict);
    for (const id of parseImportedEmployeeIds(rule.imported_employee_ids)) current.ids.add(id);
    grouped.set(key, current);
  }

  const rows: CleanerReviewRow[] = [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, group]) => {
      const cleanerValue = group.cleanerValue;
      const match = matchCleanerValue({
        cleanerValue,
        importedEmployeeIds: [...group.ids],
        members: directory.members,
        invites: directory.invites,
        roster: directory.roster,
        crews,
        crewsEnabled: crews.length > 0,
      });
      return {
        cleanerValue,
        visitCount: group.visitCount,
        seriesCount: group.seriesCount,
        importedEmployeeIds: [...group.ids],
        suggestion: group.fromNote ? cleanerValue : match.matchLabel,
        fromNote: group.fromNote,
        conflict: group.conflict,
        ...match,
      };
    });

  return {
    ok: true,
    rows,
    people: [
      ...directory.members
        .filter((row) => row.isActive && canBeScheduledAsCrew(row.role as TenantRole))
        .map((row) => ({
          id: row.userId,
          label: row.displayName || row.email || 'Member',
          kind: 'member' as const,
        })),
      ...directory.roster
        .filter((row) => !row.userId)
        .map((row) => ({
          id: row.id,
          label: `${row.fullName} (${row.email})`,
          kind: 'roster' as const,
        })),
    ],
    crews: crews.map((crew) => ({ id: crew.id, label: crew.name })),
    canAssign,
  };
}

async function assignVisitIfOpen(
  admin: Admin,
  tenantId: string,
  visitId: string,
  userIds: string[],
  alreadyAssigned: Set<string>,
): Promise<boolean> {
  if (alreadyAssigned.has(visitId)) {
    await markAssignmentApplied(admin, tenantId, visitId);
    return false;
  }
  if (userIds.length === 0) return false;
  const { error } = await admin
    .from('tenant_scheduled_visit_assignees')
    .insert(userIds.map((user_id) => ({ visit_id: visitId, user_id })));
  if (error) return false;
  await admin
    .from('tenant_scheduled_visits')
    .update({
      staffing_status: 'assigned',
      imported_assignment_applied_at: new Date().toISOString(),
    })
    .eq('id', visitId)
    .eq('tenant_id', tenantId);
  alreadyAssigned.add(visitId);
  return true;
}

function allRosterJoined(
  rosterIds: string[],
  roster: Array<{ id: string; userId: string | null }>,
  activeUserIds: Set<string>,
): string[] | null {
  const userIds: string[] = [];
  for (const rosterId of rosterIds) {
    const row = roster.find((item) => item.id === rosterId);
    if (!row?.userId || !activeUserIds.has(row.userId)) return null;
    userIds.push(row.userId);
  }
  return userIds;
}

export async function commitImportedCleanerReview(params: {
  admin: Admin;
  tenantId: string;
  choices: Record<
    string,
    { userIds?: string[]; rosterIds?: string[]; crewId?: string | null; separator?: string | null }
  >;
}): Promise<CleanerReviewCommitResult> {
  const preview = await previewImportedCleanerReview(params.admin, params.tenantId, true);
  if (!preview.ok) return preview;
  const directory = await loadEmployeeImportDirectory(params.admin, params.tenantId);
  const crews = await loadSavedCrews(params.admin, params.tenantId);
  const activeUserIds = new Set(
    directory.members
      .filter((row) => row.isActive && canBeScheduledAsCrew(row.role as TenantRole))
      .map((row) => row.userId),
  );

  let visitsAssigned = 0;
  let seriesUpdated = 0;
  let leftUnassigned = 0;

  const visits = await loadPaged<VisitRow>((afterId) => {
    let query = params.admin
      .from('tenant_scheduled_visits')
      .select(
        'id, starts_at, status, notes, imported_at, imported_cleaner_value, imported_employee_ids, imported_cleaner_conflict, imported_roster_ids, imported_assignee_user_ids, imported_assignment_applied_at, recurring_rule_id',
      )
      .eq('tenant_id', params.tenantId)
      .eq('status', 'scheduled')
      .gte('starts_at', new Date().toISOString())
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  const series = await loadPaged<SeriesRow>((afterId) => {
    let query = params.admin
      .from('recurring_appointment_rules')
      .select(
        'id, import_notes, imported_at, imported_cleaner_value, imported_employee_ids, imported_cleaner_conflict, imported_roster_ids, imported_assignee_user_ids, imported_assignment_applied_at',
      )
      .eq('tenant_id', params.tenantId)
      .eq('is_active', true)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });

  const assignedVisitIds = await loadAssignedVisitIds(
    params.admin,
    visits.rows.map((row) => row.id),
  );

  for (const review of preview.rows) {
    const choice =
      params.choices[review.cleanerValue] ??
      params.choices[normalizePersonName(review.cleanerValue)];
    let userIds = schedulableUserIds(choice?.userIds ?? review.resolvedUserIds, directory.members);
    let rosterIds = choice?.rosterIds ?? review.resolvedRosterIds;
    if (choice?.crewId) {
      const crew = crews.find((row) => row.id === choice.crewId);
      userIds = crew?.memberUserIds ?? [];
      rosterIds = [];
    }
    if ((!choice || (userIds.length === 0 && rosterIds.length === 0)) && choice?.separator) {
      const parts = splitCleanerValue(review.cleanerValue, choice.separator);
      const resolvedUsers: string[] = [];
      const resolvedRoster: string[] = [];
      let unresolved = false;
      for (const part of parts) {
        const match = matchCleanerValue({
          cleanerValue: part,
          importedEmployeeIds: [],
          members: directory.members,
          invites: directory.invites,
          roster: directory.roster,
          crews,
          crewsEnabled: crews.length > 0,
        });
        if (match.unresolved || match.ambiguous) {
          unresolved = true;
          break;
        }
        resolvedUsers.push(...match.resolvedUserIds);
        resolvedRoster.push(...match.resolvedRosterIds);
      }
      if (!unresolved) {
        userIds = [...new Set(resolvedUsers)];
        rosterIds = [...new Set(resolvedRoster)];
      }
    }

    const pendingJoin = allRosterJoined(rosterIds, directory.roster, activeUserIds);
    const readyUserIds =
      rosterIds.length > 0
        ? pendingJoin
          ? [...new Set([...(pendingJoin ?? []), ...userIds.filter((id) => activeUserIds.has(id))])]
          : null
        : schedulableUserIds(userIds, directory.members);

    for (const rule of series.rows) {
      const cleaner = cleanerValueForSeries(rule);
      if (
        !cleaner.value ||
        normalizePersonName(cleaner.value) !== normalizePersonName(review.cleanerValue)
      ) {
        continue;
      }
      if (rule.imported_assignment_applied_at) continue;
      await params.admin
        .from('recurring_appointment_rules')
        .update({
          imported_cleaner_value: cleaner.value,
          imported_roster_ids: rosterIds,
          imported_assignee_user_ids: readyUserIds ?? userIds,
          imported_assignment_applied_at: readyUserIds ? new Date().toISOString() : null,
        })
        .eq('id', rule.id)
        .eq('tenant_id', params.tenantId);
      seriesUpdated += 1;
    }

    for (const visit of visits.rows) {
      const cleaner = cleanerValueForVisit(visit);
      if (
        !cleaner.value ||
        normalizePersonName(cleaner.value) !== normalizePersonName(review.cleanerValue)
      ) {
        continue;
      }
      if (visit.imported_assignment_applied_at) continue;
      await params.admin
        .from('tenant_scheduled_visits')
        .update({
          imported_cleaner_value: cleaner.value,
          imported_roster_ids: rosterIds,
          imported_assignee_user_ids: readyUserIds ?? userIds,
        })
        .eq('id', visit.id)
        .eq('tenant_id', params.tenantId);

      if (!readyUserIds || readyUserIds.length === 0) {
        leftUnassigned += 1;
        continue;
      }
      const assigned = await assignVisitIfOpen(
        params.admin,
        params.tenantId,
        visit.id,
        schedulableUserIds(readyUserIds, directory.members),
        assignedVisitIds,
      );
      if (assigned) visitsAssigned += 1;
      else leftUnassigned += 1;
    }
  }

  return { ok: true, visitsAssigned, seriesUpdated, leftUnassigned };
}

export async function assignImportedVisitsForAcceptedEmployee(
  admin: Admin,
  tenantId: string,
  userId: string,
): Promise<void> {
  const directory = await loadEmployeeImportDirectory(admin, tenantId);
  if (!directory.schemaReady) return;
  const roster = directory.roster.find((row) => row.userId === userId);
  if (!roster) return;
  const activeUserIds = new Set(
    directory.members
      .filter((row) => row.isActive && canBeScheduledAsCrew(row.role as TenantRole))
      .map((row) => row.userId),
  );
  activeUserIds.add(userId);

  const visits = await loadPaged<VisitRow>((afterId) => {
    let query = admin
      .from('tenant_scheduled_visits')
      .select(
        'id, starts_at, status, notes, imported_at, imported_cleaner_value, imported_employee_ids, imported_cleaner_conflict, imported_roster_ids, imported_assignee_user_ids, imported_assignment_applied_at, recurring_rule_id',
      )
      .eq('tenant_id', tenantId)
      .eq('status', 'scheduled')
      .gte('starts_at', new Date().toISOString())
      .is('imported_assignment_applied_at', null)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  if (visits.missing) return;

  const assignedVisitIds = await loadAssignedVisitIds(
    admin,
    visits.rows.map((row) => row.id),
  );
  for (const visit of visits.rows) {
    const rosterIds = visit.imported_roster_ids ?? [];
    if (!rosterIds.includes(roster.id)) continue;
    const joined = allRosterJoined(rosterIds, directory.roster, activeUserIds);
    if (!joined) continue;
    const extra = (visit.imported_assignee_user_ids ?? []).filter((id) => activeUserIds.has(id));
    await assignVisitIfOpen(
      admin,
      tenantId,
      visit.id,
      [...new Set([...joined, ...extra])],
      assignedVisitIds,
    );
  }

  const series = await loadPaged<SeriesRow>((afterId) => {
    let query = admin
      .from('recurring_appointment_rules')
      .select(
        'id, import_notes, imported_at, imported_cleaner_value, imported_employee_ids, imported_cleaner_conflict, imported_roster_ids, imported_assignee_user_ids, imported_assignment_applied_at',
      )
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  for (const rule of series.rows) {
    const rosterIds = rule.imported_roster_ids ?? [];
    if (!rosterIds.includes(roster.id)) continue;
    const joined = allRosterJoined(rosterIds, directory.roster, activeUserIds);
    if (!joined) continue;
    await admin
      .from('recurring_appointment_rules')
      .update({
        imported_assignee_user_ids: joined,
        imported_assignment_applied_at: new Date().toISOString(),
      })
      .eq('id', rule.id)
      .eq('tenant_id', tenantId);
  }
}

export type ImportedAssigneeCache = Map<
  string,
  Awaited<ReturnType<typeof loadEmployeeImportDirectory>>
>;

export async function loadImportedAssigneeCache(
  admin: Admin,
  tenantId: string,
  cache: ImportedAssigneeCache,
): Promise<Awaited<ReturnType<typeof loadEmployeeImportDirectory>>> {
  const cached = cache.get(tenantId);
  if (cached) return cached;
  const directory = await loadEmployeeImportDirectory(admin, tenantId);
  cache.set(tenantId, directory);
  return directory;
}

export async function importedAssigneesForRule(
  admin: Admin,
  rule: {
    tenant_id: string;
    imported_roster_ids?: string[] | null;
    imported_assignee_user_ids?: string[] | null;
  },
  cache?: ImportedAssigneeCache,
): Promise<string[]> {
  const stored = rule.imported_assignee_user_ids ?? [];
  const rosterIds = rule.imported_roster_ids ?? [];
  if (stored.length === 0 && rosterIds.length === 0) return [];
  const directory = cache
    ? await loadImportedAssigneeCache(admin, rule.tenant_id, cache)
    : await loadEmployeeImportDirectory(admin, rule.tenant_id);
  if (!directory.schemaReady) return [];
  const active = new Set(
    directory.members
      .filter((row) => row.isActive && canBeScheduledAsCrew(row.role as TenantRole))
      .map((row) => row.userId),
  );
  if (rosterIds.length > 0) {
    const joined = allRosterJoined(rosterIds, directory.roster, active);
    if (!joined) return [];
    return [...new Set([...joined, ...stored.filter((id) => active.has(id))])];
  }
  return stored.filter((id) => active.has(id));
}
