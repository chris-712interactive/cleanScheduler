import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { materializeRecurringVisitsForRuleIds } from '@/lib/schedule/recurringVisitMaterialize';
import { serializeImportedEmployeeIds } from '@/lib/tenant/employeeImport/names';
import { isMissingEmployeeImportSchema } from '@/lib/tenant/employeeImport/schema';
import type { ScheduleImportDisposition } from '@/lib/tenant/scheduleImport/types';

type Admin = SupabaseClient<Database>;

const MISSING_IMPORT_COLUMNS =
  'Schedule import needs migration 0181_schedule_csv_import.sql applied on this database.';
const INSERT_CHUNK = 50;

export type ScheduleImportWriteResult = {
  visitsCreated: number;
  seriesCreated: number;
  seriesVisitsCreated: number;
  failed: number;
  failedDispositions: ScheduleImportDisposition[];
  error?: string;
};

function missingImportColumn(message: string | undefined): boolean {
  return Boolean(
    message && /external_ref|imported_at|visit_reminders_enabled|import_notes/i.test(message),
  );
}

function chunk<T>(items: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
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
  let seriesVisitsCreated = 0;
  let failed = 0;
  const failedDispositions: ScheduleImportDisposition[] = [];
  const createdRuleIds: string[] = [];
  const materializerErrors: string[] = [];

  for (const batch of chunk(seriesRows, INSERT_CHUNK)) {
    const payload = batch.map((row) => ({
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
      imported_cleaner_value: row.draft.assignedTo,
      imported_employee_ids: serializeImportedEmployeeIds(row.draft.assignedEmployeeIds),
      imported_cleaner_conflict: row.draft.cleanerConflict,
    }));
    const { data, error } = await params.admin
      .from('recurring_appointment_rules')
      .insert(payload)
      .select('id');
    if (!error && data) {
      seriesCreated += data.length;
      createdRuleIds.push(...data.map((row) => row.id));
      continue;
    }
    if (missingImportColumn(error?.message)) {
      return {
        visitsCreated,
        seriesCreated,
        seriesVisitsCreated,
        failed: failed + batch.length,
        failedDispositions: [...failedDispositions, ...batch],
        error: MISSING_IMPORT_COLUMNS,
      };
    }
    if (isMissingEmployeeImportSchema(error)) {
      const retry = await params.admin
        .from('recurring_appointment_rules')
        .insert(
          batch.map((row) => ({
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
          })),
        )
        .select('id');
      if (!retry.error && retry.data) {
        seriesCreated += retry.data.length;
        createdRuleIds.push(...retry.data.map((item) => item.id));
        continue;
      }
    }
    for (const row of batch) {
      const one = await params.admin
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
          imported_cleaner_value: row.draft.assignedTo,
          imported_employee_ids: serializeImportedEmployeeIds(row.draft.assignedEmployeeIds),
          imported_cleaner_conflict: row.draft.cleanerConflict,
        })
        .select('id')
        .maybeSingle();
      if (one.error || !one.data) {
        failed += 1;
        failedDispositions.push(row);
        continue;
      }
      seriesCreated += 1;
      createdRuleIds.push(one.data.id);
    }
  }

  if (createdRuleIds.length > 0) {
    const materialized = await materializeRecurringVisitsForRuleIds(
      params.tenantId,
      createdRuleIds,
    );
    seriesVisitsCreated = materialized.inserted;
    materializerErrors.push(...materialized.errors);
  }

  for (const batch of chunk(visitRows, INSERT_CHUNK)) {
    const payload = batch.map((row) => ({
      tenant_id: params.tenantId,
      customer_id: row.matchedCustomerId!,
      property_id: row.matchedPropertyId,
      expected_amount_cents: row.amountCents,
      title: row.draft.title,
      starts_at: row.startsAt!,
      ends_at: row.endsAt!,
      status: 'scheduled' as const,
      notes: row.notes,
      staffing_status: 'needs_staffing' as const,
      visit_purpose: 'service' as const,
      external_ref: row.draft.externalRef,
      imported_at: importedAt,
      visit_reminders_enabled: params.sendReminders,
      imported_cleaner_value: row.draft.assignedTo,
      imported_employee_ids: serializeImportedEmployeeIds(row.draft.assignedEmployeeIds),
    }));
    const { data, error } = await params.admin
      .from('tenant_scheduled_visits')
      .insert(payload)
      .select('id');
    if (!error && data) {
      visitsCreated += data.length;
      continue;
    }
    if (missingImportColumn(error?.message)) {
      return {
        visitsCreated,
        seriesCreated,
        seriesVisitsCreated,
        failed: failed + batch.length,
        failedDispositions: [...failedDispositions, ...batch],
        error: MISSING_IMPORT_COLUMNS,
      };
    }
    if (isMissingEmployeeImportSchema(error)) {
      const retry = await params.admin
        .from('tenant_scheduled_visits')
        .insert(
          batch.map((row) => ({
            tenant_id: params.tenantId,
            customer_id: row.matchedCustomerId!,
            property_id: row.matchedPropertyId,
            expected_amount_cents: row.amountCents,
            title: row.draft.title,
            starts_at: row.startsAt!,
            ends_at: row.endsAt!,
            status: 'scheduled' as const,
            notes: row.notes,
            staffing_status: 'needs_staffing' as const,
            visit_purpose: 'service' as const,
            external_ref: row.draft.externalRef,
            imported_at: importedAt,
            visit_reminders_enabled: params.sendReminders,
          })),
        )
        .select('id');
      if (!retry.error && retry.data) {
        visitsCreated += retry.data.length;
        continue;
      }
    }
    for (const row of batch) {
      const one = await params.admin.from('tenant_scheduled_visits').insert({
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
        imported_cleaner_value: row.draft.assignedTo,
        imported_employee_ids: serializeImportedEmployeeIds(row.draft.assignedEmployeeIds),
      });
      if (one.error) {
        failed += 1;
        failedDispositions.push(row);
        continue;
      }
      visitsCreated += 1;
    }
  }

  return {
    visitsCreated,
    seriesCreated,
    seriesVisitsCreated,
    failed,
    failedDispositions,
    error: materializerErrors.length > 0 ? materializerErrors.slice(0, 5).join(' ') : undefined,
  };
}
