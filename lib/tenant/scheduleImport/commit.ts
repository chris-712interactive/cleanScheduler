import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { materializeRecurringVisitsForRuleIds } from '@/lib/schedule/recurringVisitMaterialize';
import type { ScheduleImportDisposition } from '@/lib/tenant/scheduleImport/types';

type Admin = SupabaseClient<Database>;

const MISSING_IMPORT_COLUMNS =
  'Schedule import needs migration 0181_schedule_csv_import.sql applied on this database.';

export type ScheduleImportWriteResult = {
  visitsCreated: number;
  seriesCreated: number;
  failed: number;
  failedDispositions: ScheduleImportDisposition[];
  error?: string;
};

function missingImportColumn(message: string | undefined): boolean {
  return Boolean(
    message && /external_ref|imported_at|visit_reminders_enabled|import_notes/i.test(message),
  );
}

export async function commitScheduleImport(params: {
  admin: Admin;
  tenantId: string;
  dispositions: ScheduleImportDisposition[];
  sendReminders: boolean;
}): Promise<ScheduleImportWriteResult> {
  const importedAt = new Date().toISOString();
  const seriesRows = params.dispositions.filter(
    (row) => row.action === 'create' && row.draft.kind === 'series',
  );
  const visitRows = params.dispositions.filter(
    (row) => row.action === 'create' && row.draft.kind === 'visit',
  );

  let seriesCreated = 0;
  let visitsCreated = 0;
  let failed = 0;
  const failedDispositions: ScheduleImportDisposition[] = [];
  const createdRuleIds: string[] = [];

  for (const row of seriesRows) {
    const { data, error } = await params.admin
      .from('recurring_appointment_rules')
      .insert({
        tenant_id: params.tenantId,
        customer_id: row.matchedCustomerId!,
        property_id: row.matchedPropertyId,
        expected_amount_cents: row.amountCents,
        title: row.draft.title,
        rrule_definition: row.rruleDefinition!,
        anchor_starts_at: row.startsAt!,
        visit_duration_minutes: row.durationMinutes ?? 120,
        horizon_days: 60,
        is_active: true,
        external_ref: row.draft.externalRef,
        imported_at: importedAt,
        visit_reminders_enabled: params.sendReminders,
        import_notes: row.notes,
      })
      .select('id')
      .maybeSingle();
    if (error || !data) {
      failed += 1;
      failedDispositions.push(row);
      if (missingImportColumn(error?.message)) {
        return {
          visitsCreated,
          seriesCreated,
          failed,
          failedDispositions,
          error: MISSING_IMPORT_COLUMNS,
        };
      }
      continue;
    }
    seriesCreated += 1;
    createdRuleIds.push(data.id);
  }

  if (createdRuleIds.length > 0) {
    await materializeRecurringVisitsForRuleIds(createdRuleIds);
  }

  for (const row of visitRows) {
    const { error } = await params.admin.from('tenant_scheduled_visits').insert({
      tenant_id: params.tenantId,
      customer_id: row.matchedCustomerId!,
      property_id: row.matchedPropertyId,
      expected_amount_cents: row.amountCents,
      title: row.draft.title,
      starts_at: row.startsAt!,
      ends_at: row.endsAt!,
      status: 'scheduled',
      notes: row.notes,
      staffing_status: 'needs_staffing',
      visit_purpose: 'service',
      external_ref: row.draft.externalRef,
      imported_at: importedAt,
      visit_reminders_enabled: params.sendReminders,
    });
    if (error) {
      failed += 1;
      failedDispositions.push(row);
      if (missingImportColumn(error.message)) {
        return {
          visitsCreated,
          seriesCreated,
          failed,
          failedDispositions,
          error: MISSING_IMPORT_COLUMNS,
        };
      }
      continue;
    }
    visitsCreated += 1;
  }

  return { visitsCreated, seriesCreated, failed, failedDispositions };
}
