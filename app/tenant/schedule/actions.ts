'use server';

import { revalidatePath } from 'next/cache';
import { invalidateTenantNavBadges } from '@/lib/portal/invalidatePortalCache';
import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { getAuthContext } from '@/lib/auth/session';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import type { Database } from '@/lib/supabase/database.types';

import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';
import { applyVisitScheduleTime } from '@/lib/schedule/applyVisitScheduleTime';
import {
  checkEmployeeAvailability,
  UNAVAILABILITY_LABEL,
} from '@/lib/schedule/employeeAvailability';
import { emitVisitWebhookEvent } from '@/lib/integrations/emitVisitWebhook';
import {
  resolveRescheduleTargetWindow,
  type AssigneeConflictInfo,
} from '@/lib/schedule/visitAssigneeConflicts';
import { applyVisitAssignees } from '@/lib/schedule/applyVisitAssignees';
import { ineligibleScheduleMessage } from '@/lib/schedule/scheduleEligibility';
import { applyRecurringSeriesEdit } from '@/lib/schedule/applyRecurringSeriesEdit';
import type { RecurringSeriesEditInput } from '@/lib/schedule/applyRecurringSeriesEdit';
import { parseRecurringEditScope } from '@/lib/schedule/recurringSeriesSplit';
import { recordRecurringOccurrenceSkip } from '@/lib/schedule/recurringOccurrenceSkips';
import { canManageScheduledVisit } from '@/lib/schedule/visitFieldWork';
import { denyUnlessMembershipPermission } from '@/lib/tenant/assertMembershipPermission';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import {
  propertyHasCoverageSubscription,
  recordCoverageCancellation,
} from '@/lib/billing/applySubscriptionCoverage';
import { resolveScheduleJobPriceCents } from '@/lib/billing/resolveVisitExpectedAmount';
import { parseCentsFromDollars } from '@/lib/billing/parseMoney';
import {
  addConsultationDurationToStartIso,
  CONSULTATION_VISIT_TITLE,
  loadConsultationDurationMinutes,
} from '@/lib/tenant/consultationDuration';
import { sanitizeInternalReturnPath } from '@/lib/tenant/customerConsultation';
import {
  notifyCustomerOfficeVisitCancelled,
  notifyCustomerOfficeVisitCreated,
  notifyCustomerOfficeVisitRescheduled,
} from '@/lib/email/officeVisitNotifications';
import {
  notifyCustomerRecurringSeries,
  notifyCustomerSeriesOccurrenceMoved,
  notifyCustomerSeriesOccurrenceSkipped,
} from '@/lib/email/recurringSeriesNotifications';
import { notifyCustomerRescheduleResolved } from '@/lib/email/rescheduleNotifications';
import { queueCleanerScheduleNotice } from '@/lib/email/notifyCleanerScheduleChanges';
import {
  clearVisitPaymentRisk,
  notifyVisitCancelled,
} from '@/lib/schedule/notifyVisitCancellation';
import type { CleanerScheduleVisit } from '@/lib/email/cleanerScheduleChange';
import { loadCleanerScheduleVisitSnapshots } from '@/lib/schedule/loadCleanerScheduleVisits';
import type { VisitDetailPatch } from '@/lib/tenant/visitDetailPatch';
import { sanitizeConsultationNotes } from '@/lib/visits/consultationNotes';

function sameCustomerInstant(left: string, right: string): boolean {
  const a = new Date(left).getTime();
  const b = new Date(right).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return left.trim() === right.trim();
  return a === b;
}

export interface ScheduleFormState {
  error?: string;
  success?: boolean;
  conflicts?: AssigneeConflictInfo[];
  needsOverlapConfirm?: boolean;
  visitPatch?: VisitDetailPatch;
  resolvedRequestId?: string;
}

const VISIT_STATUSES = new Set<Database['public']['Enums']['visit_status']>([
  'scheduled',
  'completed',
  'cancelled',
]);

async function assertCustomer(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  customerId: string,
) {
  const { data } = await admin
    .from('customers')
    .select('id')
    .eq('id', customerId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  return !!data;
}

async function assertProperty(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  customerId: string,
  propertyId: string,
) {
  const { data } = await admin
    .from('tenant_customer_properties')
    .select('id')
    .eq('id', propertyId)
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId)
    .maybeSingle();
  return !!data;
}

async function assertQuote(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  quoteId: string,
) {
  const { data } = await admin
    .from('tenant_quotes')
    .select('id')
    .eq('id', quoteId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  return !!data;
}

async function assertActiveTenantMember(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  userId: string,
): Promise<boolean> {
  const { data } = await admin
    .from('tenant_memberships')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)
    .eq('is_active', true)
    .maybeSingle();
  return !!data;
}

function publishCleanerScheduleNotice(
  admin: ReturnType<typeof createAdminClient>,
  input: {
    tenantId: string;
    actorUserId: string | null;
    before: CleanerScheduleVisit[];
    after: CleanerScheduleVisit[];
  },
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

const SERIES_SCOPE_REQUIRED = 'Choose this visit only, or this and future visits.';

async function cleanerDisplayNames(
  admin: ReturnType<typeof createAdminClient>,
  userIds: string[],
): Promise<string[]> {
  const ids = [...new Set(userIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return [];
  const { data } = await admin
    .from('user_profiles')
    .select('user_id, display_name')
    .in('user_id', ids);
  const byId = new Map(
    (data ?? []).map((row) => [row.user_id, row.display_name?.trim() || 'Team member']),
  );
  return ids.map((id) => byId.get(id) || 'Team member');
}

async function saveThisAndFutureVisits(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  input: Omit<RecurringSeriesEditInput, 'tenantId' | 'timeZone'>,
): Promise<ScheduleFormState> {
  const { data: current } = await admin
    .from('tenant_scheduled_visits')
    .select('id, recurring_rule_id')
    .eq('id', input.visitId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  const ruleId = current?.recurring_rule_id;
  const { data: siblings } = ruleId
    ? await admin
        .from('tenant_scheduled_visits')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('recurring_rule_id', ruleId)
    : { data: [] as { id: string }[] };
  const siblingIds = (siblings ?? []).map((row) => row.id);
  const before = await loadCleanerScheduleVisitSnapshots(admin, tenantId, siblingIds);
  const { data: previousCrewRows } = await admin
    .from('tenant_scheduled_visit_assignees')
    .select('user_id')
    .eq('visit_id', input.visitId);
  const previousCleanerNames = await cleanerDisplayNames(
    admin,
    (previousCrewRows ?? []).map((row) => row.user_id),
  );
  const tenantTimezone = await loadTenantTimezone(admin, tenantId);
  const applied = await applyRecurringSeriesEdit(admin, {
    ...input,
    tenantId,
    timeZone: tenantTimezone,
  });
  if (!applied.ok) {
    return {
      error: applied.error,
      conflicts: applied.conflicts,
      needsOverlapConfirm: applied.needsOverlapConfirm,
    };
  }

  if (!applied.unchanged && applied.newRuleId) {
    try {
      const cleanerNames = await cleanerDisplayNames(admin, applied.cleanerUserIds);
      await notifyCustomerRecurringSeries(admin, {
        tenantId,
        customerId: applied.customerId,
        ruleId: applied.newRuleId,
        action: 'changed',
        previous: {
          ...applied.previous,
          anchorStartsAt: applied.previousStartsAt,
          cleanerNames: previousCleanerNames,
        },
        snapshot: {
          ...applied.next,
          anchorStartsAt: applied.edited.startsAt,
          cleanerNames,
        },
        followingWindow: {
          startsAt: applied.edited.startsAt,
          endsAt: applied.edited.endsAt,
        },
      });
    } catch (emailError) {
      console.error(
        '[recurringSeries] future edit email failed:',
        emailError instanceof Error ? emailError.message : 'unknown',
      );
    }

    if (before.ok) {
      const after = await loadCleanerScheduleVisitSnapshots(admin, tenantId, siblingIds);
      if (after.ok) {
        const auth = await getAuthContext();
        publishCleanerScheduleNotice(admin, {
          tenantId,
          actorUserId: auth?.user.id ?? null,
          before: before.visits,
          after: after.visits,
        });
      }
    }
  }

  revalidatePath('/schedule');
  revalidatePath(`/schedule/${input.visitId}`);
  revalidatePath('/schedule/recurring');
  return {
    success: true,
    visitPatch: {
      startsAt: applied.edited.startsAt,
      endsAt: applied.edited.endsAt,
      title: applied.edited.title,
      notes: applied.edited.notes,
      expectedAmountCents: applied.edited.expectedAmountCents,
      assignees: applied.edited.assignees,
      assigneeUserIds: applied.edited.assigneeUserIds,
    },
  };
}

async function loadTenantTimezone(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
): Promise<string> {
  const { data } = await admin.from('tenants').select('timezone').eq('id', tenantId).maybeSingle();
  return data?.timezone ?? 'America/New_York';
}

export async function createScheduledVisit(
  _prev: ScheduleFormState,
  formData: FormData,
): Promise<ScheduleFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const propertyRaw = String(formData.get('property_id') ?? '').trim();
  const quoteRaw = String(formData.get('quote_id') ?? '').trim();
  const purposeRaw = String(formData.get('visit_purpose') ?? 'service').trim();
  const visitPurpose: Database['public']['Enums']['scheduled_visit_purpose'] =
    purposeRaw === 'consultation' ? 'consultation' : 'service';
  const titleRaw = String(formData.get('title') ?? '').trim();
  const startsRaw = String(formData.get('starts_at') ?? '').trim();
  const endsRaw = String(formData.get('ends_at') ?? '').trim();
  const notesRaw = String(formData.get('notes') ?? '').trim();
  const jobPriceDollars = String(formData.get('job_price_dollars') ?? '').trim();
  const statusRaw = String(formData.get('status') ?? 'scheduled').trim();
  const consultationTemplateRaw = String(
    formData.get('consultation_service_template_id') ?? '',
  ).trim();

  if (!slug || !customerId || !startsRaw) {
    return { error: 'Workspace, customer, and start time are required.' };
  }

  const membership = await requireTenantPortalAccess(slug, '/schedule/new');
  const denied = await denyUnlessMembershipPermission(membership, 'schedule.manage');
  if (denied) return { error: denied };
  const admin = createAdminClient();

  const title = visitPurpose === 'consultation' ? CONSULTATION_VISIT_TITLE : titleRaw || 'Visit';
  const notes = sanitizeConsultationNotes(notesRaw);
  const status =
    visitPurpose === 'consultation'
      ? 'scheduled'
      : VISIT_STATUSES.has(statusRaw as Database['public']['Enums']['visit_status'])
        ? (statusRaw as Database['public']['Enums']['visit_status'])
        : 'scheduled';

  if (status === 'cancelled') {
    const permissions = await resolveMembershipPermissions(admin, membership);
    if (!canManageScheduledVisit(membership.role, permissions)) {
      return { error: 'Only owners and admins can cancel a visit.' };
    }
  }

  if (visitPurpose !== 'consultation' && !endsRaw) {
    return { error: 'End time is required.' };
  }

  if (!(await assertCustomer(admin, membership.tenantId, customerId))) {
    return { error: 'Customer not found in this workspace.' };
  }

  let propertyId: string | null = null;
  if (propertyRaw) {
    if (!(await assertProperty(admin, membership.tenantId, customerId, propertyRaw))) {
      return { error: 'Service location does not belong to this customer.' };
    }
    propertyId = propertyRaw;
  }

  let quoteId: string | null = null;
  let consultationServiceTemplateId: string | null = null;
  if (visitPurpose === 'consultation') {
    if (quoteRaw) {
      return { error: 'Consultation visits cannot be linked to a quote.' };
    }
    if (!consultationTemplateRaw) {
      return { error: 'Select a service type for this consultation.' };
    }
    const { data: template } = await admin
      .from('tenant_service_templates')
      .select('id')
      .eq('id', consultationTemplateRaw)
      .eq('tenant_id', membership.tenantId)
      .eq('kind', 'service_line')
      .eq('is_active', true)
      .maybeSingle();
    if (!template?.id) {
      return { error: 'Service type not found in this workspace.' };
    }
    consultationServiceTemplateId = template.id;
  } else if (quoteRaw) {
    if (!(await assertQuote(admin, membership.tenantId, quoteRaw))) {
      return { error: 'Quote not found in this workspace.' };
    }
    quoteId = quoteRaw;
  }

  const tenantTimezone = await loadTenantTimezone(admin, membership.tenantId);
  const startsAt = parseTenantDatetimeLocalToIso(startsRaw, tenantTimezone);
  if (!startsAt) {
    return { error: 'Invalid start time.' };
  }

  let endsAt: string;
  if (visitPurpose === 'consultation') {
    const durationMinutes = await loadConsultationDurationMinutes(admin, membership.tenantId);
    endsAt = addConsultationDurationToStartIso(startsAt, durationMinutes);
  } else {
    const parsedEndsAt = parseTenantDatetimeLocalToIso(endsRaw, tenantTimezone);
    if (!parsedEndsAt) {
      return { error: 'Invalid end time.' };
    }
    endsAt = parsedEndsAt;
  }

  if (new Date(endsAt) < new Date(startsAt)) {
    return { error: 'End time must be after start time.' };
  }

  const pricing =
    visitPurpose === 'consultation'
      ? { expectedAmountCents: 0 }
      : await resolveScheduleJobPriceCents(admin, {
          tenantId: membership.tenantId,
          quoteId,
          jobPriceDollars,
        });
  if ('error' in pricing) {
    return { error: pricing.error };
  }

  const confirmUnavailable = formData.get('confirm_unavailable') === 'true';

  const ins = await admin
    .from('tenant_scheduled_visits')
    .insert({
      tenant_id: membership.tenantId,
      customer_id: customerId,
      property_id: propertyId,
      quote_id: quoteId,
      expected_amount_cents: pricing.expectedAmountCents,
      title,
      visit_purpose: visitPurpose,
      consultation_service_template_id: consultationServiceTemplateId,
      starts_at: startsAt,
      ends_at: endsAt,
      status,
      notes: notes || null,
      staffing_status: 'needs_staffing',
    })
    .select('id')
    .single();

  if (ins.error || !ins.data?.id) {
    return { error: ins.error?.message ?? 'Could not create visit.' };
  }

  const visitId = ins.data.id;

  const assigneeIds = formData
    .getAll('assignee_user_id')
    .map((x) => String(x).trim())
    .filter((x) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x),
    );
  const uniqueAssignees = [...new Set(assigneeIds)];
  const blocked = await ineligibleScheduleMessage(
    admin,
    membership.tenantId,
    uniqueAssignees,
    visitPurpose === 'consultation' ? 'consultation' : 'service',
  );
  if (blocked) {
    await admin.from('tenant_scheduled_visits').delete().eq('id', visitId);
    return { error: blocked };
  }

  for (const uid of uniqueAssignees) {
    if (!(await assertActiveTenantMember(admin, membership.tenantId, uid))) {
      await admin.from('tenant_scheduled_visits').delete().eq('id', visitId);
      return { error: 'One or more crew selections are not active members of this workspace.' };
    }
  }

  if (uniqueAssignees.length > 0 && status === 'scheduled' && !confirmUnavailable) {
    const unavailable: string[] = [];
    for (const uid of uniqueAssignees) {
      const result = await checkEmployeeAvailability(admin, {
        tenantId: membership.tenantId,
        userId: uid,
        startsAt,
        endsAt,
      });
      if (!result.available) {
        unavailable.push(`${uid}:${result.reasons.map((r) => UNAVAILABILITY_LABEL[r]).join(', ')}`);
      }
    }
    if (unavailable.length > 0) {
      await admin.from('tenant_scheduled_visits').delete().eq('id', visitId);
      return {
        error: `Some crew are unavailable at this time (${unavailable.length}). Adjust the time, pick different crew, or confirm scheduling anyway.`,
        needsOverlapConfirm: true,
      };
    }
  }

  if (uniqueAssignees.length > 0) {
    const insA = await admin
      .from('tenant_scheduled_visit_assignees')
      .insert(uniqueAssignees.map((user_id) => ({ visit_id: visitId, user_id })));
    if (insA.error) {
      await admin.from('tenant_scheduled_visits').delete().eq('id', visitId);
      return { error: insA.error.message };
    }

    const staffingStatus = confirmUnavailable ? 'override_confirmed' : 'assigned';
    await admin
      .from('tenant_scheduled_visits')
      .update({ staffing_status: staffingStatus })
      .eq('id', visitId)
      .eq('tenant_id', membership.tenantId);
  }

  if (status === 'scheduled' && uniqueAssignees.length > 0) {
    const loaded = await loadCleanerScheduleVisitSnapshots(admin, membership.tenantId, [visitId]);
    const after =
      loaded.ok && loaded.visits.length > 0
        ? loaded.visits
        : [
            {
              id: visitId,
              title,
              customerName: 'Customer',
              startsAt,
              endsAt,
              status,
              routeSequence: null,
              assigneeIds: uniqueAssignees,
            },
          ];
    const auth = await getAuthContext();
    publishCleanerScheduleNotice(admin, {
      tenantId: membership.tenantId,
      actorUserId: auth?.user.id ?? null,
      before: after.map((row) => ({ ...row, assigneeIds: [] })),
      after,
    });
  }

  if (status === 'cancelled') {
    const { data: cancelledVisit } = await admin
      .from('tenant_scheduled_visits')
      .select('id, title, starts_at, ends_at, customer_id')
      .eq('id', visitId)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();
    if (cancelledVisit) {
      const { data: crew } = await admin
        .from('tenant_scheduled_visit_assignees')
        .select('user_id')
        .eq('visit_id', visitId);
      await notifyVisitCancelled(admin, {
        tenantId: membership.tenantId,
        visitId,
        customerId: cancelledVisit.customer_id,
        title: cancelledVisit.title,
        startsAt: cancelledVisit.starts_at,
        endsAt: cancelledVisit.ends_at,
        assigneeIds: (crew ?? []).map((row) => row.user_id),
        actorUserId: (await getAuthContext())?.user.id ?? null,
      });
    }
  }

  if (status === 'scheduled') {
    await emitVisitWebhookEvent(admin, 'visit.scheduled', {
      tenantId: membership.tenantId,
      visitId,
      customerId,
      title,
      startsAt: startsAt,
      status,
    });
    try {
      await notifyCustomerOfficeVisitCreated(admin, {
        tenantId: membership.tenantId,
        visitId,
      });
    } catch (emailError) {
      console.error(
        '[officeVisit] email failed:',
        emailError instanceof Error ? emailError.message : 'unknown',
      );
    }
  }

  revalidatePath('/schedule');
  revalidatePath('/schedule/new');
  const returnTo = sanitizeInternalReturnPath(String(formData.get('return_to') ?? ''));
  redirect(returnTo ?? '/schedule');
}

export async function deleteScheduledVisit(
  _prev: ScheduleFormState,
  formData: FormData,
): Promise<ScheduleFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();

  if (!slug || !visitId) {
    return { error: 'Missing visit.' };
  }

  const membership = await requireTenantPortalAccess(slug, '/schedule');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canManageScheduledVisit(membership.role, permissions)) {
    return { error: 'Only owners and admins can delete a visit.' };
  }

  const { data: visit, error: loadErr } = await admin
    .from('tenant_scheduled_visits')
    .select('id, title, recurring_rule_id, starts_at, ends_at, customer_id, property_id')
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (loadErr || !visit) {
    return { error: 'Visit not found.' };
  }

  const partyRaw = String(formData.get('coverage_party') ?? '').trim();
  const party = partyRaw === 'company' || partyRaw === 'customer' ? partyRaw : null;
  const needsParty = await propertyHasCoverageSubscription(
    admin,
    membership.tenantId,
    visit.customer_id,
    visit.property_id,
  );
  if (needsParty && !party) {
    return { error: 'Choose whether the company or the customer cancelled this visit.' };
  }
  if (party) {
    await recordCoverageCancellation(admin, {
      tenantId: membership.tenantId,
      visitId,
      party,
    });
  }

  if (visit.recurring_rule_id) {
    await recordRecurringOccurrenceSkip(admin, {
      recurringRuleId: visit.recurring_rule_id,
      startsAt: visit.starts_at,
      visitId: visit.id,
    });
  }

  const beforeDelete = await loadCleanerScheduleVisitSnapshots(admin, membership.tenantId, [
    visitId,
  ]);

  const del = await admin
    .from('tenant_scheduled_visits')
    .delete()
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId);

  if (del.error) {
    return { error: del.error.message };
  }

  let customerNotified = false;
  if (visit.recurring_rule_id) {
    try {
      const sent = await notifyCustomerSeriesOccurrenceSkipped(admin, {
        tenantId: membership.tenantId,
        customerId: visit.customer_id,
        ruleId: visit.recurring_rule_id,
        visitId: visit.id,
        title: visit.title,
        startsAt: visit.starts_at,
        endsAt: visit.ends_at,
      });
      customerNotified = sent.emailed > 0;
    } catch (emailError) {
      console.error(
        '[recurringSeries] occurrence email failed:',
        emailError instanceof Error ? emailError.message : 'unknown',
      );
    }
  } else {
    try {
      const sent = await notifyCustomerOfficeVisitCancelled(admin, {
        tenantId: membership.tenantId,
        customerId: visit.customer_id,
        visitId: visit.id,
        title: visit.title,
        startsAt: visit.starts_at,
        endsAt: visit.ends_at,
      });
      customerNotified = sent.emailed > 0;
    } catch (emailError) {
      console.error(
        '[officeVisit] cancel email failed:',
        emailError instanceof Error ? emailError.message : 'unknown',
      );
    }
  }

  if (beforeDelete.ok && beforeDelete.visits.length > 0) {
    const auth = await getAuthContext();
    publishCleanerScheduleNotice(admin, {
      tenantId: membership.tenantId,
      actorUserId: auth?.user.id ?? null,
      before: beforeDelete.visits,
      after: beforeDelete.visits.map((row) => ({ ...row, status: 'deleted', assigneeIds: [] })),
    });
    const assigneeIds = [...new Set(beforeDelete.visits.flatMap((row) => row.assigneeIds))];
    await notifyVisitCancelled(admin, {
      tenantId: membership.tenantId,
      visitId,
      customerId: visit.customer_id,
      title: visit.title,
      startsAt: visit.starts_at,
      endsAt: visit.ends_at,
      assigneeIds,
      actorUserId: auth?.user.id ?? null,
      notifyCustomer: false,
      notifyCleaners: false,
      customerNotified,
      cleanersNotified: assigneeIds.length > 0,
    });
  } else {
    await notifyVisitCancelled(admin, {
      tenantId: membership.tenantId,
      visitId,
      customerId: visit.customer_id,
      title: visit.title,
      startsAt: visit.starts_at,
      endsAt: visit.ends_at,
      notifyCustomer: false,
      notifyCleaners: false,
      customerNotified,
      cleanersNotified: false,
    });
  }

  revalidatePath('/schedule');
  revalidatePath('/schedule/new');
  redirect('/schedule');
}

export async function clearVisitAtRiskAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const visitIdOk =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(visitId);
  if (!slug || !visitIdOk) return;

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canManageScheduledVisit(membership.role, permissions)) return;
  await clearVisitPaymentRisk(admin, { tenantId: membership.tenantId, visitId });
  revalidatePath('/schedule');
  revalidatePath(`/schedule/${visitId}`);
}

export async function updateScheduledVisitTimes(
  _prev: ScheduleFormState,
  formData: FormData,
): Promise<ScheduleFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const startsRaw = String(formData.get('starts_at') ?? '').trim();
  const endsRaw = String(formData.get('ends_at') ?? '').trim();

  if (!slug || !visitId || !startsRaw) {
    return { error: 'Workspace, visit, and start time are required.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canManageScheduledVisit(membership.role, permissions)) {
    return { error: 'Only owners and admins can change a visit time.' };
  }

  const { data: visit, error: vErr } = await admin
    .from('tenant_scheduled_visits')
    .select(
      'id, status, checked_in_at, visit_purpose, title, starts_at, ends_at, recurring_rule_id, customer_id',
    )
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (vErr || !visit) {
    return { error: 'Visit not found.' };
  }

  if (visit.status !== 'scheduled') {
    return { error: 'Only scheduled visits can have their time updated.' };
  }

  if (visit.checked_in_at) {
    return {
      error:
        'This visit has been checked in. Contact an admin if the time still needs to be changed.',
    };
  }

  const tenantTimezone = await loadTenantTimezone(admin, membership.tenantId);
  const startsAt = parseTenantDatetimeLocalToIso(startsRaw, tenantTimezone);
  if (!startsAt) {
    return { error: 'Invalid start time.' };
  }

  let endsAt: string;
  if (visit.visit_purpose === 'consultation') {
    const durationMinutes = await loadConsultationDurationMinutes(admin, membership.tenantId);
    endsAt = addConsultationDurationToStartIso(startsAt, durationMinutes);
  } else {
    const parsedEndsAt = parseTenantDatetimeLocalToIso(endsRaw, tenantTimezone);
    if (!parsedEndsAt) {
      return { error: 'Invalid end time.' };
    }
    endsAt = parsedEndsAt;
  }

  if (new Date(endsAt) <= new Date(startsAt)) {
    return { error: 'End time must be after start time.' };
  }

  if (visit.recurring_rule_id) {
    const scope = parseRecurringEditScope(String(formData.get('edit_scope') ?? ''));
    if (!scope) return { error: SERIES_SCOPE_REQUIRED };
    if (scope === 'future') {
      return saveThisAndFutureVisits(admin, membership.tenantId, {
        visitId,
        confirmOverlap: String(formData.get('confirm_overlap') ?? '') === '1',
        confirmUnavailable: String(formData.get('confirm_unavailable') ?? '') === 'true',
        startsAt,
        endsAt,
      });
    }
  }

  const confirmOverlap = String(formData.get('confirm_overlap') ?? '') === '1';
  const confirmUnavailable = String(formData.get('confirm_unavailable') ?? '') === 'true';
  const beforeTimes = await loadCleanerScheduleVisitSnapshots(admin, membership.tenantId, [
    visitId,
  ]);

  const applied = await applyVisitScheduleTime(admin, {
    tenantId: membership.tenantId,
    visitId,
    startsAt,
    endsAt,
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

  const timeChanged =
    !sameCustomerInstant(visit.starts_at, startsAt) || !sameCustomerInstant(visit.ends_at, endsAt);
  if (timeChanged) {
    try {
      if (visit.recurring_rule_id) {
        await notifyCustomerSeriesOccurrenceMoved(admin, {
          tenantId: membership.tenantId,
          customerId: visit.customer_id,
          ruleId: visit.recurring_rule_id,
          visitId,
          title: visit.title,
          previousStartsAt: visit.starts_at,
          previousEndsAt: visit.ends_at,
          nextStartsAt: startsAt,
          nextEndsAt: endsAt,
        });
      } else {
        await notifyCustomerOfficeVisitRescheduled(admin, {
          tenantId: membership.tenantId,
          visitId,
          previousStartsAt: visit.starts_at,
          previousEndsAt: visit.ends_at,
          nextStartsAt: startsAt,
          nextEndsAt: endsAt,
        });
      }
    } catch (emailError) {
      console.error(
        '[officeVisit] time email failed:',
        emailError instanceof Error ? emailError.message : 'unknown',
      );
    }
  }

  if (beforeTimes.ok) {
    const auth = await getAuthContext();
    publishCleanerScheduleNotice(admin, {
      tenantId: membership.tenantId,
      actorUserId: auth?.user.id ?? null,
      before: beforeTimes.visits,
      after: beforeTimes.visits.map((row) => ({ ...row, startsAt, endsAt })),
    });
  }

  revalidatePath('/schedule');
  revalidatePath(`/schedule/${visitId}`);
  revalidatePath('/schedule/reschedule-requests');
  return {
    success: true,
    visitPatch: { startsAt, endsAt },
  };
}

export async function resolveVisitRescheduleRequest(
  _prev: ScheduleFormState,
  formData: FormData,
): Promise<ScheduleFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const requestId = String(formData.get('request_id') ?? '').trim();
  const resolution = String(formData.get('resolution') ?? '').trim() as 'completed' | 'declined';
  const note = String(formData.get('tenant_response_note') ?? '').trim();
  const confirmOverlap = String(formData.get('confirm_overlap') ?? '') === '1';

  if (!slug || !requestId) {
    return { error: 'Missing request.' };
  }

  if (resolution !== 'completed' && resolution !== 'declined') {
    return { error: 'Invalid resolution.' };
  }

  const membership = await requireTenantPortalAccess(slug, '/schedule/reschedule-requests');
  const denied = await denyUnlessMembershipPermission(membership, 'schedule.manage');
  if (denied) return { error: denied };
  const auth = await getAuthContext();
  const actorId = auth?.user?.id ?? null;

  const admin = createAdminClient();

  const { data: request, error: reqErr } = await admin
    .from('visit_reschedule_requests')
    .select(
      `
      id,
      visit_id,
      customer_id,
      preferred_starts_at,
      preferred_ends_at,
      original_starts_at,
      original_ends_at,
      tenant_scheduled_visits (
        starts_at,
        ends_at,
        status,
        checked_in_at
      )
    `,
    )
    .eq('id', requestId)
    .eq('tenant_id', membership.tenantId)
    .eq('status', 'pending')
    .maybeSingle();

  if (reqErr || !request) {
    return { error: 'Request was already handled or could not be found.' };
  }

  const visit = request.tenant_scheduled_visits;
  if (!visit) {
    return { error: 'The linked visit no longer exists.' };
  }

  let appliedStartsAt: string | null = null;
  let appliedEndsAt: string | null = null;

  if (resolution === 'completed') {
    const window = resolveRescheduleTargetWindow(
      request.preferred_starts_at,
      request.preferred_ends_at,
      visit.starts_at,
      visit.ends_at,
    );
    if ('error' in window) {
      return { error: window.error };
    }

    appliedStartsAt = window.startsAt;
    appliedEndsAt = window.endsAt;

    const { data: tenantRow } = await admin
      .from('tenants')
      .select('timezone')
      .eq('id', membership.tenantId)
      .maybeSingle();
    const tenantTimezone = tenantRow?.timezone ?? 'America/New_York';

    const beforeTimes = await loadCleanerScheduleVisitSnapshots(admin, membership.tenantId, [
      request.visit_id,
    ]);
    const applied = await applyVisitScheduleTime(admin, {
      tenantId: membership.tenantId,
      visitId: request.visit_id,
      startsAt: window.startsAt,
      endsAt: window.endsAt,
      confirmOverlap,
      confirmUnavailable: false,
      tenantTimezone,
    });

    if (applied.ok && beforeTimes.ok) {
      publishCleanerScheduleNotice(admin, {
        tenantId: membership.tenantId,
        actorUserId: actorId,
        before: beforeTimes.visits,
        after: beforeTimes.visits.map((row) => ({
          ...row,
          startsAt: window.startsAt,
          endsAt: window.endsAt,
        })),
      });
    }

    if (!applied.ok) {
      return {
        error: applied.error,
        conflicts: applied.conflicts,
        needsOverlapConfirm: applied.needsOverlapConfirm,
      };
    }
  }

  const nextStatus = resolution === 'completed' ? ('completed' as const) : ('declined' as const);

  const { data: updated, error: updErr } = await admin
    .from('visit_reschedule_requests')
    .update({
      status: nextStatus,
      resolved_at: new Date().toISOString(),
      resolved_by_user_id: actorId,
      tenant_response_note: note || null,
      original_starts_at: request.original_starts_at ?? visit.starts_at,
      original_ends_at: request.original_ends_at ?? visit.ends_at,
      ...(resolution === 'completed'
        ? {
            applied_starts_at: appliedStartsAt,
            applied_ends_at: appliedEndsAt,
          }
        : {}),
    })
    .eq('id', requestId)
    .eq('tenant_id', membership.tenantId)
    .eq('status', 'pending')
    .select('id');

  if (updErr) {
    return { error: updErr.message };
  }

  if (!updated?.length) {
    return { error: 'Request was already handled or could not be found.' };
  }

  await notifyCustomerRescheduleResolved(admin, {
    tenantId: membership.tenantId,
    customerId: request.customer_id,
    visitId: request.visit_id,
    resolution,
    tenantNote: note || null,
    appliedStartsAt,
    appliedEndsAt,
    previousStartsAt: visit.starts_at,
    previousEndsAt: visit.ends_at,
  });

  revalidatePath('/schedule/reschedule-requests');
  revalidatePath('/schedule');
  revalidatePath(`/schedule/${request.visit_id}`);
  invalidateTenantNavBadges(membership.tenantId);
  return {
    success: true,
    resolvedRequestId: requestId,
    visitPatch:
      resolution === 'completed' && appliedStartsAt && appliedEndsAt
        ? { startsAt: appliedStartsAt, endsAt: appliedEndsAt }
        : undefined,
  };
}

export async function updateVisitJobPrice(
  _prev: ScheduleFormState,
  formData: FormData,
): Promise<ScheduleFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const jobPriceDollars = String(formData.get('job_price_dollars') ?? '').trim();

  if (!slug || !visitId) {
    return { error: 'Missing visit.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const denied = await denyUnlessMembershipPermission(membership, 'schedule.manage');
  if (denied) return { error: denied };

  const cents = parseCentsFromDollars(jobPriceDollars);
  if (cents == null || cents <= 0) {
    return { error: 'Enter a job price greater than zero.' };
  }

  const admin = createAdminClient();
  const { data: visit, error: loadErr } = await admin
    .from('tenant_scheduled_visits')
    .select('id, status, recurring_rule_id')
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (loadErr || !visit) {
    return { error: 'Visit not found.' };
  }

  if (visit.status !== 'scheduled') {
    return { error: 'Job price can only be updated on scheduled visits.' };
  }

  if (visit.recurring_rule_id) {
    const scope = parseRecurringEditScope(String(formData.get('edit_scope') ?? ''));
    if (!scope) return { error: SERIES_SCOPE_REQUIRED };
    if (scope === 'future') {
      return saveThisAndFutureVisits(admin, membership.tenantId, {
        visitId,
        confirmOverlap: false,
        confirmUnavailable: false,
        expectedAmountCents: cents,
      });
    }
  }

  const { error: upErr } = await admin
    .from('tenant_scheduled_visits')
    .update({
      expected_amount_cents: cents,
      updated_at: new Date().toISOString(),
    })
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId);

  if (upErr) {
    return { error: upErr.message };
  }

  revalidatePath('/schedule');
  revalidatePath(`/schedule/${visitId}`);
  return {
    success: true,
    visitPatch: { expectedAmountCents: cents },
  };
}

export async function updateVisitJobDetails(
  _prev: ScheduleFormState,
  formData: FormData,
): Promise<ScheduleFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const titleRaw = String(formData.get('title') ?? '').trim();
  const notes = sanitizeConsultationNotes(String(formData.get('notes') ?? ''));

  if (!slug || !visitId) {
    return { error: 'Missing visit.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const denied = await denyUnlessMembershipPermission(membership, 'schedule.manage');
  if (denied) return { error: denied };

  const title = titleRaw.slice(0, 160) || 'Visit';

  const admin = createAdminClient();
  const { data: visit, error: loadErr } = await admin
    .from('tenant_scheduled_visits')
    .select('id, status, visit_purpose, recurring_rule_id')
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (loadErr || !visit) {
    return { error: 'Visit not found.' };
  }

  if (visit.status !== 'scheduled') {
    return { error: 'Job notes can only be updated on scheduled visits.' };
  }

  const nextTitle = visit.visit_purpose === 'consultation' ? CONSULTATION_VISIT_TITLE : title;

  if (visit.recurring_rule_id) {
    const scope = parseRecurringEditScope(String(formData.get('edit_scope') ?? ''));
    if (!scope) return { error: SERIES_SCOPE_REQUIRED };
    if (scope === 'future') {
      return saveThisAndFutureVisits(admin, membership.tenantId, {
        visitId,
        confirmOverlap: false,
        confirmUnavailable: false,
        title: nextTitle,
        notes: notes || null,
      });
    }
  }

  const { error: upErr } = await admin
    .from('tenant_scheduled_visits')
    .update({
      title: nextTitle,
      notes: notes || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId);

  if (upErr) {
    return { error: upErr.message };
  }

  revalidatePath('/schedule');
  revalidatePath(`/schedule/${visitId}`);
  return {
    success: true,
    visitPatch: { title: nextTitle, notes: notes || null },
  };
}

export async function updateScheduledVisitAssignees(
  _prev: ScheduleFormState,
  formData: FormData,
): Promise<ScheduleFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();

  if (!slug || !visitId) {
    return { error: 'Workspace and visit are required.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canManageScheduledVisit(membership.role, permissions)) {
    return { error: 'Only owners and admins can change visit crew.' };
  }

  const assigneeIds = formData
    .getAll('assignee_user_id')
    .map((x) => String(x).trim())
    .filter((x) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x),
    );

  const confirmOverlap = String(formData.get('confirm_overlap') ?? '') === '1';
  const confirmUnavailable = String(formData.get('confirm_unavailable') ?? '') === 'true';
  const startsRaw = String(formData.get('starts_at') ?? '').trim();
  const endsRaw = String(formData.get('ends_at') ?? '').trim();

  const tenantTimezone = await loadTenantTimezone(admin, membership.tenantId);
  const beforeCrew = await loadCleanerScheduleVisitSnapshots(admin, membership.tenantId, [visitId]);

  let startsAtOverride: string | undefined;
  let endsAtOverride: string | undefined;
  if (startsRaw && endsRaw) {
    const parsedStart = parseTenantDatetimeLocalToIso(startsRaw, tenantTimezone);
    const parsedEnd = parseTenantDatetimeLocalToIso(endsRaw, tenantTimezone);
    if (parsedStart && parsedEnd && new Date(parsedEnd) > new Date(parsedStart)) {
      startsAtOverride = parsedStart;
      endsAtOverride = parsedEnd;
    }
  }

  const { data: crewVisit } = await admin
    .from('tenant_scheduled_visits')
    .select('recurring_rule_id')
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (crewVisit?.recurring_rule_id) {
    const scope = parseRecurringEditScope(String(formData.get('edit_scope') ?? ''));
    if (!scope) return { error: SERIES_SCOPE_REQUIRED };
    if (scope === 'future') {
      return saveThisAndFutureVisits(admin, membership.tenantId, {
        visitId,
        confirmOverlap,
        confirmUnavailable,
        assigneeUserIds: assigneeIds,
        availabilityStartsAt: startsAtOverride,
        availabilityEndsAt: endsAtOverride,
      });
    }
  }

  const applied = await applyVisitAssignees(admin, {
    tenantId: membership.tenantId,
    visitId,
    assigneeUserIds: assigneeIds,
    confirmOverlap,
    confirmUnavailable,
    tenantTimezone,
    startsAt: startsAtOverride,
    endsAt: endsAtOverride,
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
        startsAt: startsAtOverride ?? row.startsAt,
        endsAt: endsAtOverride ?? row.endsAt,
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
