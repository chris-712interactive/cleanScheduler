'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/server';
import { tenantRoleError } from '@/lib/auth/tenantRoleAccess';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { parseScheduleColumnMap } from '@/lib/tenant/scheduleImport/columnMap';
import { parseScheduleImportCsv } from '@/lib/tenant/scheduleImport/parseScheduleImportCsv';
import {
  loadExistingCustomersForScheduleImport,
  loadExistingSeriesForScheduleImport,
  loadExistingVisitsForScheduleImport,
  loadJobTypeDurations,
  loadTenantTimeZone,
} from '@/lib/tenant/scheduleImport/loadExisting';
import { disposeScheduleImportDrafts } from '@/lib/tenant/scheduleImport/matchExisting';
import { buildScheduleImportPreview } from '@/lib/tenant/scheduleImport/preview';
import { commitScheduleImport as writeScheduleImport } from '@/lib/tenant/scheduleImport/commit';
import {
  SCHEDULE_IMPORT_MAX_BYTES,
  type ScheduleImportCommitResult,
  type ScheduleImportDisposition,
  type ScheduleImportIssue,
  type ScheduleImportMappingMode,
  type ScheduleImportOptions,
  type ScheduleImportPreviewResult,
  type ScheduleImportSource,
} from '@/lib/tenant/scheduleImport/types';
import {
  assertPermission,
  permissionDeniedMessage,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';

const SOURCES = new Set(['auto', 'jobber_visits', 'jobber_recurring', 'housecall_jobs', 'generic']);

function readOptions(formData: FormData): ScheduleImportOptions {
  const sourceRaw = String(formData.get('import_source') ?? 'auto');
  const source = SOURCES.has(sourceRaw) ? (sourceRaw as ScheduleImportOptions['source']) : 'auto';
  const mappingRaw = String(formData.get('mapping_mode') ?? 'preset');
  const mappingMode: ScheduleImportMappingMode = mappingRaw === 'custom' ? 'custom' : 'preset';
  return {
    source,
    mappingMode,
    columnMap: parseScheduleColumnMap(String(formData.get('column_map') ?? '')),
    sendReminders: String(formData.get('send_reminders') ?? '') === 'on',
  };
}

async function readCsvText(formData: FormData): Promise<{ text: string } | { error: string }> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose a CSV file to import.' };
  }
  if (file.size > SCHEDULE_IMPORT_MAX_BYTES) {
    return { error: 'That file is larger than 5 MB.' };
  }
  const name = file.name.toLowerCase();
  const mime = file.type.toLowerCase();
  const csvName = name.endsWith('.csv') || name.endsWith('.txt');
  const csvMime =
    mime === '' ||
    mime === 'text/csv' ||
    mime === 'text/plain' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/csv';
  if (!csvName || !csvMime) {
    return { error: 'Upload a .csv file. Other file types are not accepted.' };
  }
  return { text: await file.text() };
}

async function authorizeImport(slug: string) {
  const membership = await requireTenantPortalAccess(slug, '/schedule/import');
  const roleError = tenantRoleError(membership.role, 'admin');
  if (roleError) {
    throw new Error(roleError);
  }
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  assertPermission(permissions, 'schedule.manage');
  assertPermission(permissions, 'customers.manage');
  return { membership, admin };
}

function actionError(error: unknown, fallback: string): string {
  return (
    permissionDeniedMessage(error) ??
    (error instanceof Error && error.message.startsWith('This action requires')
      ? error.message
      : fallback)
  );
}

function customerLabel(disposition: ScheduleImportDisposition): string {
  const draft = disposition.draft;
  return (
    draft.fullName ||
    [draft.firstName, draft.lastName].filter(Boolean).join(' ') ||
    draft.email ||
    'Unknown customer'
  );
}

function issuesFromDispositions(
  dispositions: ScheduleImportDisposition[],
  failed: ScheduleImportDisposition[],
  failureMessage: string | undefined,
): ScheduleImportIssue[] {
  const issues: ScheduleImportIssue[] = [];
  for (const row of dispositions) {
    if (row.action !== 'skip') continue;
    issues.push({
      sourceRow: row.draft.sourceRow,
      customer: customerLabel(row),
      title: row.draft.title,
      reason: row.skipDetail ?? 'Skipped',
    });
  }
  for (const row of failed) {
    issues.push({
      sourceRow: row.draft.sourceRow,
      customer: customerLabel(row),
      title: row.draft.title,
      reason: failureMessage ?? 'Could not save this row.',
    });
  }
  return issues;
}

async function planImport(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  text: string,
  options: ScheduleImportOptions,
) {
  const parsed = parseScheduleImportCsv(text, options);
  if (!parsed.ok) return parsed;
  const [customers, visits, series, jobTypeMinutes, timeZone] = await Promise.all([
    loadExistingCustomersForScheduleImport(admin, tenantId),
    loadExistingVisitsForScheduleImport(admin, tenantId),
    loadExistingSeriesForScheduleImport(admin, tenantId),
    loadJobTypeDurations(admin, tenantId),
    loadTenantTimeZone(admin, tenantId),
  ]);
  const dispositions = disposeScheduleImportDrafts({
    drafts: parsed.parsed.drafts,
    customers,
    visits,
    series,
    timeZone,
    jobTypeMinutes,
  });
  return { ok: true as const, parsed: parsed.parsed, dispositions, timeZone };
}

export async function previewScheduleImport(
  formData: FormData,
): Promise<ScheduleImportPreviewResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Workspace is required.' };

  try {
    const { membership, admin } = await authorizeImport(slug);
    const file = await readCsvText(formData);
    if ('error' in file) return { ok: false, error: file.error };
    const planned = await planImport(admin, membership.tenantId, file.text, readOptions(formData));
    if (!planned.ok) return planned;
    return buildScheduleImportPreview({
      parsed: planned.parsed,
      dispositions: planned.dispositions,
      timeZone: planned.timeZone,
    });
  } catch (error) {
    return { ok: false, error: actionError(error, 'Could not read that CSV.') };
  }
}

export async function commitScheduleImport(
  formData: FormData,
): Promise<ScheduleImportCommitResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Workspace is required.' };

  try {
    const { membership, admin } = await authorizeImport(slug);
    const file = await readCsvText(formData);
    if ('error' in file) return { ok: false, error: file.error };
    const options = readOptions(formData);
    const planned = await planImport(admin, membership.tenantId, file.text, options);
    if (!planned.ok) return { ok: false, error: planned.error };

    const skipped = planned.dispositions.filter((row) => row.action === 'skip').length;
    const creates = planned.dispositions.filter((row) => row.action === 'create').length;
    if (creates === 0) {
      return {
        ok: true,
        visitsCreated: 0,
        seriesCreated: 0,
        seriesVisitsCreated: 0,
        skipped,
        failed: 0,
        issues: issuesFromDispositions(planned.dispositions, [], undefined),
      };
    }

    const written = await writeScheduleImport({
      admin,
      tenantId: membership.tenantId,
      dispositions: planned.dispositions,
      sendReminders: options.sendReminders,
    });
    const issues = issuesFromDispositions(
      planned.dispositions,
      written.failedDispositions,
      written.error,
    );

    if (written.visitsCreated === 0 && written.seriesCreated === 0 && written.failed > 0) {
      return {
        ok: false,
        error: written.error ?? 'Import failed before any visits were saved.',
        visitsCreated: 0,
        seriesCreated: 0,
        seriesVisitsCreated: 0,
        skipped,
        failed: written.failed,
        issues,
      };
    }

    revalidatePath('/schedule');
    revalidatePath('/schedule/recurring');
    revalidatePath('/schedule/import');

    return {
      ok: true,
      visitsCreated: written.visitsCreated,
      seriesCreated: written.seriesCreated,
      seriesVisitsCreated: written.seriesVisitsCreated,
      skipped,
      failed: written.failed,
      error: written.failed > 0 ? written.error : undefined,
      warning: written.failed > 0 ? undefined : written.error,
      issues,
    };
  } catch (error) {
    return { ok: false, error: actionError(error, 'Could not import that CSV.') };
  }
}

export type { ScheduleImportSource };
