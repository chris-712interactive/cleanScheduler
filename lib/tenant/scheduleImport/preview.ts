import { formatWorkspaceDateTime } from '@/lib/datetime/formatInTimeZone';
import { skipReasonLabel } from '@/lib/tenant/scheduleImport/matchExisting';
import { sourceLabel } from '@/lib/tenant/scheduleImport/profiles';
import {
  SCHEDULE_IMPORT_PREVIEW_ROWS,
  type ParsedScheduleCsv,
  type ScheduleImportDisposition,
  type ScheduleImportPreview,
  type ScheduleImportPreviewRow,
} from '@/lib/tenant/scheduleImport/types';

function customerLabel(disposition: ScheduleImportDisposition): string {
  const draft = disposition.draft;
  return (
    draft.fullName ||
    [draft.firstName, draft.lastName].filter(Boolean).join(' ') ||
    draft.email ||
    'Unknown customer'
  );
}

function toPreviewRow(
  disposition: ScheduleImportDisposition,
  timeZone: string,
): ScheduleImportPreviewRow {
  return {
    sourceRow: disposition.draft.sourceRow,
    kind: disposition.draft.kind,
    customer: customerLabel(disposition),
    title: disposition.draft.title,
    when: disposition.startsAt
      ? formatWorkspaceDateTime(disposition.startsAt, timeZone)
      : (disposition.draft.dateRaw ?? disposition.draft.scheduleStartRaw ?? '—'),
    action: disposition.action,
    skipReason: disposition.skipReason,
    reason:
      disposition.action === 'skip'
        ? (disposition.skipDetail ?? skipReasonLabel(disposition.skipReason))
        : null,
    warnings: disposition.draft.warnings,
  };
}

export function buildScheduleImportPreview(params: {
  parsed: ParsedScheduleCsv;
  dispositions: ScheduleImportDisposition[];
  timeZone: string;
}): ScheduleImportPreview {
  const visits = params.dispositions.filter(
    (row) => row.action === 'create' && row.draft.kind === 'visit',
  ).length;
  const series = params.dispositions.filter(
    (row) => row.action === 'create' && row.draft.kind === 'series',
  ).length;
  const skipped = params.dispositions.filter((row) => row.action === 'skip').length;
  const unmatched = params.dispositions.filter(
    (row) => row.skipReason === 'unmatched_customer' || row.skipReason === 'unmatched_property',
  ).length;
  const duplicates = params.dispositions.filter((row) => row.skipReason === 'duplicate').length;
  const warnings = params.dispositions.filter((row) => row.draft.warnings.length > 0).length;
  return {
    ok: true,
    source: params.parsed.source,
    sourceLabel: sourceLabel(params.parsed.source),
    mappedColumns: params.parsed.mappedColumns,
    ignoredColumns: params.parsed.ignoredColumns,
    headers: params.parsed.headers,
    fieldMap: params.parsed.fieldMap,
    mappingNote: params.parsed.mappingNote,
    mappingMode: params.parsed.mappingMode,
    counts: { visits, series, skipped, unmatched, duplicates, warnings },
    rows: params.dispositions
      .slice(0, SCHEDULE_IMPORT_PREVIEW_ROWS)
      .map((row) => toPreviewRow(row, params.timeZone)),
    totalDrafts: params.dispositions.length,
  };
}
