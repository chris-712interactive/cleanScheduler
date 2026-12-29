import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isSavedCrewUuid,
  isMissingSavedCrewsSchema,
  snapshotCrewAssignees,
} from '@/lib/crews/savedCrews';
import { ineligibleScheduleMessage } from '@/lib/schedule/scheduleEligibility';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

/** Form value that removes the saved crew from a series. */
export const SERIES_SAVED_CREW_CLEAR = '__clear__';

export const SERIES_SAVED_CREW_UNAVAILABLE =
  'Saved crews on a repeating series are not ready in this workspace yet. They appear after the database update.';

export type SeriesSavedCrewChoice =
  | { action: 'unchanged' }
  | { action: 'clear' }
  | { action: 'assign'; crewId: string }
  | { action: 'invalid' };

export function parseSeriesSavedCrewField(raw: FormDataEntryValue | null): SeriesSavedCrewChoice {
  if (raw == null) return { action: 'unchanged' };
  const value = String(raw).trim();
  if (!value) return { action: 'unchanged' };
  if (value === SERIES_SAVED_CREW_CLEAR) return { action: 'clear' };
  if (isSavedCrewUuid(value)) return { action: 'assign', crewId: value };
  return { action: 'invalid' };
}

export function isMissingSeriesSavedCrewColumn(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const message = error.message?.toLowerCase() ?? '';
  if (!message.includes('saved_crew_id')) return false;
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    message.includes('column') ||
    message.includes('schema')
  );
}

export type SeriesCrewMembersResult =
  { ok: true; userIds: string[] } | { ok: false; error: string; skip: boolean };

/**
 * Active member user ids for a crew in this workspace.
 * An archived crew, a missing crew, or a crew with no active members returns an empty list
 * (`skip`) so a generator can still create the visit. A real query error does not skip.
 */
export async function loadActiveSavedCrewUserIds(
  admin: Admin,
  tenantId: string,
  crewId: string,
): Promise<SeriesCrewMembersResult> {
  if (!isSavedCrewUuid(crewId)) {
    return { ok: false, error: 'That saved crew was not found.', skip: true };
  }

  const crew = await admin
    .from('tenant_crews')
    .select('id, is_active')
    .eq('id', crewId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (crew.error) {
    if (isMissingSavedCrewsSchema(crew.error)) {
      return { ok: false, error: SERIES_SAVED_CREW_UNAVAILABLE, skip: true };
    }
    return { ok: false, error: crew.error.message, skip: false };
  }
  if (!crew.data?.is_active) {
    return { ok: false, error: 'That saved crew was not found.', skip: true };
  }

  const links = await admin
    .from('tenant_crew_members')
    .select('membership_id')
    .eq('crew_id', crewId)
    .eq('tenant_id', tenantId);
  if (links.error) {
    if (isMissingSavedCrewsSchema(links.error)) {
      return { ok: false, error: SERIES_SAVED_CREW_UNAVAILABLE, skip: true };
    }
    return { ok: false, error: links.error.message, skip: false };
  }

  const membershipIds = [...new Set((links.data ?? []).map((row) => row.membership_id))];
  let memberRows: { user_id: string; is_active: boolean }[] = [];
  if (membershipIds.length > 0) {
    const people = await admin
      .from('tenant_memberships')
      .select('user_id, is_active')
      .eq('tenant_id', tenantId)
      .in('id', membershipIds);
    if (people.error) return { ok: false, error: people.error.message, skip: false };
    memberRows = people.data ?? [];
  }

  const userIds = snapshotCrewAssignees(
    memberRows.map((row) => ({ userId: row.user_id, isActive: row.is_active })),
  );
  if (userIds.length === 0) return { ok: true, userIds: [] };

  const blocked = await ineligibleScheduleMessage(admin, tenantId, userIds, 'service');
  if (blocked) return { ok: false, error: blocked, skip: false };

  return { ok: true, userIds };
}

export type ReplaceSeriesAssigneesResult =
  | { ok: true; visitIds: string[]; changed: boolean; stored: boolean }
  | { ok: false; error: string };

function sameAssigneeSet(current: readonly string[], next: readonly string[]): boolean {
  if (current.length !== next.length) return false;
  const want = new Set(next);
  if (want.size !== next.length) return false;
  return current.every((userId) => want.has(userId));
}

/**
 * Replaces assignees on every future scheduled visit of a series that has not been checked in.
 * An empty list clears those assignees. Completed and checked-in visits are left alone.
 * Does not email.
 */
export async function replaceFutureSeriesAssignees(
  admin: Admin,
  params: { tenantId: string; ruleId: string; assigneeUserIds: string[] },
): Promise<ReplaceSeriesAssigneesResult> {
  const assigneeUserIds = [
    ...new Set(params.assigneeUserIds.map((id) => id.trim()).filter(Boolean)),
  ];

  const { data: visits, error: visitError } = await admin
    .from('tenant_scheduled_visits')
    .select('id')
    .eq('tenant_id', params.tenantId)
    .eq('recurring_rule_id', params.ruleId)
    .eq('status', 'scheduled')
    .is('checked_in_at', null)
    .gte('starts_at', new Date().toISOString());
  if (visitError) return { ok: false, error: visitError.message };

  const visitIds = (visits ?? []).map((visit) => visit.id);
  if (visitIds.length === 0) return { ok: true, visitIds: [], changed: false, stored: false };

  const { data: existing, error: assigneeError } = await admin
    .from('tenant_scheduled_visit_assignees')
    .select('visit_id, user_id')
    .in('visit_id', visitIds);
  if (assigneeError) return { ok: false, error: assigneeError.message };

  const byVisit = new Map<string, string[]>();
  for (const row of existing ?? []) {
    const list = byVisit.get(row.visit_id) ?? [];
    list.push(row.user_id);
    byVisit.set(row.visit_id, list);
  }
  const already = visitIds.every((visitId) =>
    sameAssigneeSet(byVisit.get(visitId) ?? [], assigneeUserIds),
  );
  const appliedAt = new Date().toISOString();

  if (!already) {
    for (const visitId of visitIds) {
      const removed = await admin
        .from('tenant_scheduled_visit_assignees')
        .delete()
        .eq('visit_id', visitId);
      if (removed.error) return { ok: false, error: removed.error.message };
      if (assigneeUserIds.length === 0) continue;
      const inserted = await admin
        .from('tenant_scheduled_visit_assignees')
        .insert(assigneeUserIds.map((user_id) => ({ visit_id: visitId, user_id })));
      if (inserted.error) return { ok: false, error: inserted.error.message };
    }
  }

  const markedVisits = await admin
    .from('tenant_scheduled_visits')
    .update({
      imported_roster_ids: null,
      imported_assignee_user_ids: assigneeUserIds,
      imported_assignment_applied_at: appliedAt,
    })
    .eq('tenant_id', params.tenantId)
    .in('id', visitIds);
  if (markedVisits.error && !markedVisits.error.message.toLowerCase().includes('imported_')) {
    return { ok: false, error: markedVisits.error.message };
  }

  const cleared = await admin
    .from('recurring_appointment_rules')
    .update({
      imported_roster_ids: null,
      imported_assignee_user_ids: assigneeUserIds,
      imported_assignment_applied_at: appliedAt,
      updated_at: appliedAt,
    })
    .eq('id', params.ruleId)
    .eq('tenant_id', params.tenantId);
  if (cleared.error && !cleared.error.message.toLowerCase().includes('imported_')) {
    return { ok: false, error: cleared.error.message };
  }

  return { ok: true, visitIds, changed: !already, stored: true };
}

export type SeriesSavedCrewWriteResult =
  | {
      ok: true;
      visitIds: string[];
      assigneeUserIds: string[];
      changed: boolean;
      columnStored: boolean;
    }
  | { ok: false; error: string };

/**
 * Stores `saved_crew_id` on the series and copies `assigneeUserIds` onto future open visits.
 * `savedCrewId` null clears the series crew and those future assignees.
 * Does not email.
 */
export async function writeSeriesSavedCrew(
  admin: Admin,
  params: {
    tenantId: string;
    ruleId: string;
    savedCrewId: string | null;
    assigneeUserIds: string[];
  },
): Promise<SeriesSavedCrewWriteResult> {
  const updated = await admin
    .from('recurring_appointment_rules')
    .update({
      saved_crew_id: params.savedCrewId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.ruleId)
    .eq('tenant_id', params.tenantId)
    .eq('is_active', true)
    .select('id')
    .maybeSingle();
  if (updated.error) {
    if (isMissingSeriesSavedCrewColumn(updated.error)) {
      return { ok: false, error: SERIES_SAVED_CREW_UNAVAILABLE };
    }
    return { ok: false, error: updated.error.message };
  }
  if (!updated.data) return { ok: false, error: 'Series not found.' };

  const replaced = await replaceFutureSeriesAssignees(admin, {
    tenantId: params.tenantId,
    ruleId: params.ruleId,
    assigneeUserIds: params.assigneeUserIds,
  });
  if (!replaced.ok) return replaced;

  if (replaced.visitIds.length > 0) {
    const staffing = params.assigneeUserIds.length > 0 ? 'assigned' : 'needs_staffing';
    const staffingWrite = await admin
      .from('tenant_scheduled_visits')
      .update({ staffing_status: staffing })
      .eq('tenant_id', params.tenantId)
      .in('id', replaced.visitIds);
    if (staffingWrite.error) return { ok: false, error: staffingWrite.error.message };
  }

  return {
    ok: true,
    visitIds: replaced.visitIds,
    assigneeUserIds: params.assigneeUserIds,
    changed: replaced.changed,
    columnStored: true,
  };
}

/** Loads the crew and writes it onto one active series. Does not email. */
export async function assignSavedCrewToSeries(
  admin: Admin,
  params: { tenantId: string; ruleId: string; crewId: string },
): Promise<SeriesSavedCrewWriteResult> {
  const loaded = await loadActiveSavedCrewUserIds(admin, params.tenantId, params.crewId);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  if (loaded.userIds.length === 0) {
    return { ok: false, error: 'This crew has no active members.' };
  }
  return writeSeriesSavedCrew(admin, {
    tenantId: params.tenantId,
    ruleId: params.ruleId,
    savedCrewId: params.crewId,
    assigneeUserIds: loaded.userIds,
  });
}

/** Clears the series crew and the assignees on future open visits. Does not email. */
export async function clearSavedCrewOnSeries(
  admin: Admin,
  params: { tenantId: string; ruleId: string },
): Promise<SeriesSavedCrewWriteResult> {
  return writeSeriesSavedCrew(admin, {
    tenantId: params.tenantId,
    ruleId: params.ruleId,
    savedCrewId: null,
    assigneeUserIds: [],
  });
}
