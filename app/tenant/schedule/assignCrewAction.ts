'use server';

import { revalidatePath } from 'next/cache';
import { getAuthContext } from '@/lib/auth/session';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { readSavedCrewsGate } from '@/lib/crews/savedCrewGate';
import {
  SAVED_CREWS_UNAVAILABLE,
  isMissingSavedCrewsSchema,
  isSavedCrewUuid,
  snapshotCrewAssignees,
} from '@/lib/crews/savedCrews';
import { queueCleanerScheduleNotice } from '@/lib/email/notifyCleanerScheduleChanges';
import { applyVisitAssignees } from '@/lib/schedule/applyVisitAssignees';
import { assignSavedCrewToSeries } from '@/lib/schedule/seriesSavedCrew';
import { loadCleanerScheduleVisitSnapshots } from '@/lib/schedule/loadCleanerScheduleVisits';
import { loadTenantTimezone } from '@/lib/schedule/memberScheduleProfile';
import { canManageScheduledVisit } from '@/lib/schedule/visitFieldWork';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { createAdminClient } from '@/lib/supabase/server';
import type { ScheduleFormState } from './actions';

function publishCleanerScheduleNotice(
  admin: ReturnType<typeof createAdminClient>,
  input: Parameters<typeof queueCleanerScheduleNotice>[1],
): void {
  try {
    queueCleanerScheduleNotice(admin, input);
  } catch (error) {
    console.error(
      '[cleanerSchedule] queue failed:',
      error instanceof Error ? error.message : 'unknown',
    );
  }
}

export async function assignSavedCrewAction(
  _prev: ScheduleFormState,
  formData: FormData,
): Promise<ScheduleFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const crewId = String(formData.get('crew_id') ?? '').trim();
  if (!slug || !visitId || !isSavedCrewUuid(crewId)) {
    return { error: 'Workspace, visit, and crew are required.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canManageScheduledVisit(membership.role, permissions)) {
    return { error: 'Only owners and admins can change visit crew.' };
  }

  const scope = String(formData.get('edit_scope') ?? '').trim();
  const gate = await readSavedCrewsGate(admin, membership.tenantId);
  if (!gate.enabled) return { error: gate.message };

  if (scope === 'future') {
    const visit = await admin
      .from('tenant_scheduled_visits')
      .select('id, recurring_rule_id')
      .eq('id', visitId)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();
    if (visit.error) return { error: visit.error.message };
    if (!visit.data?.recurring_rule_id) {
      return { error: 'This visit is not part of a repeating series.' };
    }

    const { data: upcoming } = await admin
      .from('tenant_scheduled_visits')
      .select('id')
      .eq('tenant_id', membership.tenantId)
      .eq('recurring_rule_id', visit.data.recurring_rule_id)
      .eq('status', 'scheduled')
      .is('checked_in_at', null)
      .gte('starts_at', new Date().toISOString());
    const visitIds = (upcoming ?? []).map((row) => row.id);
    const beforeCrew = await loadCleanerScheduleVisitSnapshots(
      admin,
      membership.tenantId,
      visitIds,
    );
    const assigned = await assignSavedCrewToSeries(admin, {
      tenantId: membership.tenantId,
      ruleId: visit.data.recurring_rule_id,
      crewId,
    });
    if (!assigned.ok) return { error: assigned.error };

    if (beforeCrew.ok && assigned.visitIds.length > 0) {
      const afterCrew = await loadCleanerScheduleVisitSnapshots(
        admin,
        membership.tenantId,
        assigned.visitIds,
      );
      if (afterCrew.ok) {
        const auth = await getAuthContext();
        publishCleanerScheduleNotice(admin, {
          tenantId: membership.tenantId,
          actorUserId: auth?.user.id ?? null,
          before: beforeCrew.visits,
          after: afterCrew.visits,
        });
      }
    }

    revalidatePath('/schedule');
    revalidatePath('/schedule/recurring');
    revalidatePath(`/schedule/${visitId}`);
    const patched = assigned.visitIds.includes(visitId);
    return {
      success: true,
      ...(patched
        ? {
            visitPatch: {
              assigneeUserIds: assigned.assigneeUserIds,
            },
          }
        : {}),
    };
  }

  const crew = await admin
    .from('tenant_crews')
    .select('id, is_active')
    .eq('id', crewId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (crew.error) {
    if (isMissingSavedCrewsSchema(crew.error)) return { error: SAVED_CREWS_UNAVAILABLE };
    return { error: crew.error.message };
  }
  if (!crew.data || !crew.data.is_active) {
    return { error: 'That saved crew was not found.' };
  }

  const links = await admin
    .from('tenant_crew_members')
    .select('membership_id')
    .eq('crew_id', crewId)
    .eq('tenant_id', membership.tenantId);
  if (links.error) {
    if (isMissingSavedCrewsSchema(links.error)) return { error: SAVED_CREWS_UNAVAILABLE };
    return { error: links.error.message };
  }

  const membershipIds = [...new Set((links.data ?? []).map((row) => row.membership_id))];
  let memberRows: { user_id: string; is_active: boolean }[] = [];
  if (membershipIds.length > 0) {
    const people = await admin
      .from('tenant_memberships')
      .select('user_id, is_active')
      .eq('tenant_id', membership.tenantId)
      .in('id', membershipIds);
    if (people.error) return { error: people.error.message };
    memberRows = people.data ?? [];
  }

  const assigneeUserIds = snapshotCrewAssignees(
    memberRows.map((row) => ({ userId: row.user_id, isActive: row.is_active })),
  );
  if (assigneeUserIds.length === 0) {
    return { error: 'This crew has no active members.' };
  }

  const confirmOverlap = String(formData.get('confirm_overlap') ?? '') === '1';
  const confirmUnavailable = String(formData.get('confirm_unavailable') ?? '') === 'true';
  const tenantTimezone = await loadTenantTimezone(admin, membership.tenantId);
  const beforeCrew = await loadCleanerScheduleVisitSnapshots(admin, membership.tenantId, [visitId]);

  const applied = await applyVisitAssignees(admin, {
    tenantId: membership.tenantId,
    visitId,
    assigneeUserIds,
    confirmOverlap,
    confirmUnavailable,
    tenantTimezone,
  });

  if (!applied.ok) {
    return {
      error: applied.error,
      conflicts: applied.conflicts,
      needsOverlapConfirm: applied.needsOverlapConfirm,
    };
  }

  if (beforeCrew.ok) {
    const auth = await getAuthContext();
    publishCleanerScheduleNotice(admin, {
      tenantId: membership.tenantId,
      actorUserId: auth?.user.id ?? null,
      before: beforeCrew.visits,
      after: beforeCrew.visits.map((row) => ({
        ...row,
        assigneeIds: applied.assigneeUserIds,
      })),
    });
  }

  revalidatePath('/schedule');
  revalidatePath(`/schedule/${visitId}`);
  return {
    success: true,
    visitPatch: {
      assignees: applied.assignees,
      assigneeUserIds: applied.assigneeUserIds,
    },
  };
}
