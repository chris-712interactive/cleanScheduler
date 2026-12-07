import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_TENANT_TIMEZONE } from '@/lib/datetime/formatInTimeZone';
import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';
import { planRecurringSeriesSplit, type SplitVisit } from '@/lib/schedule/recurringSeriesSplit';
import {
  previewSeriesVisits,
  seriesPreviewCleanerName,
  type SeriesPreviewVisit,
} from '@/lib/schedule/seriesVisitPreview';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

export async function previewVisitSeriesChange(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    startsLocal?: string | null;
    endsLocal?: string | null;
  },
): Promise<{ visits: SeriesPreviewVisit[]; note: string | null }> {
  const { data: visit, error: visitError } = await admin
    .from('tenant_scheduled_visits')
    .select('id, customer_id, recurring_rule_id, starts_at, ends_at, status, checked_in_at')
    .eq('id', params.visitId)
    .eq('tenant_id', params.tenantId)
    .maybeSingle();
  if (visitError || !visit?.recurring_rule_id) {
    return { visits: [], note: 'This visit is not part of a series.' };
  }

  const [{ data: rule }, { data: tenant }, { data: assignees }] = await Promise.all([
    admin
      .from('recurring_appointment_rules')
      .select(
        'id, title, rrule_definition, anchor_starts_at, visit_duration_minutes, horizon_days, is_active',
      )
      .eq('id', visit.recurring_rule_id)
      .eq('tenant_id', params.tenantId)
      .maybeSingle(),
    admin.from('tenants').select('timezone').eq('id', params.tenantId).maybeSingle(),
    admin.from('tenant_scheduled_visit_assignees').select('user_id').eq('visit_id', visit.id),
  ]);
  if (!rule?.is_active) return { visits: [], note: 'Series not found.' };

  const timeZone = tenant?.timezone?.trim() || DEFAULT_TENANT_TIMEZONE;
  const userIds = [...new Set((assignees ?? []).map((row) => row.user_id))];
  let cleanerName = 'Unassigned';
  if (userIds.length > 0) {
    const { data: profiles } = await admin
      .from('user_profiles')
      .select('user_id, display_name')
      .in('user_id', userIds);
    const byId = new Map(
      (profiles ?? []).map((row) => [row.user_id, row.display_name?.trim() || 'Team member']),
    );
    cleanerName = seriesPreviewCleanerName(
      userIds.map((id) => byId.get(id) || 'Team member').join(', '),
    );
  }

  const startsLocal = params.startsLocal?.trim() ?? '';
  const endsLocal = params.endsLocal?.trim() ?? '';
  let rruleDefinition = rule.rrule_definition;
  let anchorStartsAt = rule.anchor_starts_at;
  let durationMinutes = rule.visit_duration_minutes ?? 120;
  const skipStartsAt: string[] = [];

  if (startsLocal && endsLocal) {
    const startsAt = parseTenantDatetimeLocalToIso(startsLocal, timeZone);
    const endsAt = parseTenantDatetimeLocalToIso(endsLocal, timeZone);
    if (!startsAt || !endsAt) return { visits: [], note: 'That visit time is not valid.' };
    const { data: rows } = await admin
      .from('tenant_scheduled_visits')
      .select(
        'id, starts_at, ends_at, status, checked_in_at, completion_invoice_id, coverage_addon_invoice_id',
      )
      .eq('tenant_id', params.tenantId)
      .eq('recurring_rule_id', rule.id);
    const seriesVisits = rows ?? [];
    const visitIds = seriesVisits.map((row) => row.id);
    const invoiced = new Set<string>();
    if (visitIds.length > 0) {
      const { data: invoices } = await admin
        .from('tenant_invoices')
        .select('visit_id')
        .eq('tenant_id', params.tenantId)
        .in('visit_id', visitIds);
      for (const invoice of invoices ?? []) {
        if (invoice.visit_id) invoiced.add(invoice.visit_id);
      }
    }
    const { data: skips } = await admin
      .from('recurring_appointment_occurrence_skips')
      .select('visit_id, starts_at')
      .eq('recurring_rule_id', rule.id);
    const movedVisitIds = (skips ?? [])
      .map((row) => row.visit_id)
      .filter((id): id is string => Boolean(id));
    const splitVisits: SplitVisit[] = seriesVisits.map((row) => ({
      id: row.id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      status: row.status,
      checkedInAt: row.checked_in_at,
      invoiced:
        invoiced.has(row.id) ||
        row.completion_invoice_id != null ||
        row.coverage_addon_invoice_id != null,
    }));
    const plan = planRecurringSeriesSplit({
      timeZone,
      rruleDefinition: rule.rrule_definition,
      anchorStartsAt: rule.anchor_starts_at,
      editedVisitId: visit.id,
      splitStartsAt: visit.starts_at,
      editedStartsAt: startsAt,
      editedEndsAt: endsAt,
      visits: splitVisits,
      movedVisitIds,
      horizonDays: rule.horizon_days,
    });
    if (!plan.ok) return { visits: [], note: plan.error };
    rruleDefinition = plan.newRrule;
    anchorStartsAt = plan.newAnchorStartsAt;
    durationMinutes = plan.newDurationMinutes;
    skipStartsAt.push(...plan.newSkips);
  } else {
    const { data: skips } = await admin
      .from('recurring_appointment_occurrence_skips')
      .select('starts_at')
      .eq('recurring_rule_id', rule.id);
    skipStartsAt.push(...(skips ?? []).map((row) => row.starts_at));
  }

  return {
    visits: previewSeriesVisits({
      rruleDefinition,
      anchorStartsAt,
      durationMinutes,
      timeZone,
      cleanerName,
      skipStartsAt,
    }),
    note: null,
  };
}
