import { parseCsvTable } from '@/lib/csv/parseCsv';
import { mapScheduleRows, parseScheduleColumnMap } from '@/lib/tenant/scheduleImport/columnMap';
import {
  columnReportFor,
  detectScheduleImportSource,
  fieldMapFor,
  mappingNoteFor,
  presetColumnMap,
  sourceLabel,
} from '@/lib/tenant/scheduleImport/profiles';
import {
  SCHEDULE_IMPORT_MAX_ROWS,
  type ParsedScheduleCsv,
  type ScheduleImportDraft,
  type ScheduleImportOptions,
  type ScheduleImportSource,
} from '@/lib/tenant/scheduleImport/types';

export { parseScheduleColumnMap };

export function parseScheduleImportCsv(
  text: string,
  options: Partial<ScheduleImportOptions> = {},
): { ok: true; parsed: ParsedScheduleCsv } | { ok: false; error: string } {
  const sourceChoice = options.source ?? 'auto';
  const mappingMode = options.mappingMode ?? 'preset';
  const table = parseCsvTable(text);
  if (table.headers.length === 0 || table.headers.every((header) => !header.trim())) {
    return { ok: false, error: 'That file has no header row.' };
  }
  const dataRows = table.rows.filter((row) => row.some((cell) => cell.trim()));
  if (dataRows.length === 0) {
    return { ok: false, error: 'That file has a header row but no visits.' };
  }
  if (dataRows.length > SCHEDULE_IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: `That file has ${dataRows.length} rows. Imports are limited to ${SCHEDULE_IMPORT_MAX_ROWS} rows.`,
    };
  }

  const detected = detectScheduleImportSource(table.headers);
  const source: ScheduleImportSource = sourceChoice === 'auto' ? detected : sourceChoice;
  if (
    mappingMode !== 'custom' &&
    sourceChoice === 'jobber_visits' &&
    detected !== 'jobber_visits'
  ) {
    return {
      ok: false,
      error:
        'This file does not look like a Jobber Visits report. Choose Spreadsheet and map the columns yourself.',
    };
  }
  if (
    mappingMode !== 'custom' &&
    sourceChoice === 'jobber_recurring' &&
    detected !== 'jobber_recurring'
  ) {
    return {
      ok: false,
      error:
        'This file does not look like a Jobber Recurring jobs report. Choose Spreadsheet and map the columns yourself.',
    };
  }
  if (
    mappingMode !== 'custom' &&
    sourceChoice === 'housecall_jobs' &&
    detected !== 'housecall_jobs'
  ) {
    return {
      ok: false,
      error:
        'This file does not look like a Housecall Pro jobs export. Choose Spreadsheet and map the columns yourself.',
    };
  }

  const customMap =
    mappingMode === 'custom'
      ? (options.columnMap ?? parseScheduleColumnMap('') ?? suggestFallback(table.headers))
      : null;
  if (mappingMode === 'custom' && customMap && !customMap.date && !customMap.scheduleStart) {
    return { ok: false, error: 'Choose a Date or Schedule start column before previewing.' };
  }
  if (
    mappingMode === 'custom' &&
    customMap &&
    !customMap.fullName &&
    !customMap.firstName &&
    !customMap.email &&
    !customMap.customerExternalId
  ) {
    return {
      ok: false,
      error: 'Choose a customer name, email, or customer id column before previewing.',
    };
  }

  const map = customMap ?? presetColumnMap(table.headers, source);
  const drafts = collapseSeriesDrafts(mapScheduleRows(table.headers, dataRows, map, source));
  const columns = columnReportFor(table.headers, source, customMap);
  return {
    ok: true,
    parsed: {
      source,
      drafts,
      ...columns,
      headers: table.headers,
      fieldMap: fieldMapFor(table.headers, source, customMap),
      mappingNote:
        mappingMode === 'custom'
          ? 'Custom column choices are in use. Only the columns you selected are imported.'
          : mappingNoteFor(source),
      mappingMode,
    },
  };
}

function suggestFallback(headers: string[]) {
  return presetColumnMap(headers, 'generic');
}

/** Many appointment rows for the same recurring job become one series, using the earliest date. */
export function collapseSeriesDrafts(drafts: ScheduleImportDraft[]): ScheduleImportDraft[] {
  const series: ScheduleImportDraft[] = [];
  const visits: ScheduleImportDraft[] = [];
  const groups = new Map<string, ScheduleImportDraft>();

  for (const draft of drafts) {
    if (draft.kind !== 'series') {
      visits.push(draft);
      continue;
    }
    const key = [
      draft.externalRef ?? '',
      (draft.customerExternalRef ?? '').toLowerCase(),
      (draft.email ?? '').toLowerCase(),
      (draft.fullName ?? `${draft.firstName ?? ''} ${draft.lastName ?? ''}`).trim().toLowerCase(),
      (draft.street ?? '').toLowerCase(),
      (draft.postalCode ?? '').replace(/\D/g, '').slice(0, 5),
      (draft.frequencyRaw ?? '').toLowerCase(),
    ].join('|');
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, draft);
      continue;
    }
    existing.warnings = [
      ...existing.warnings,
      'Later appointments for this series were collapsed.',
    ];
  }

  series.push(...groups.values());
  return [...series, ...visits];
}

export function scheduleImportSourceLabel(source: ScheduleImportSource): string {
  return sourceLabel(source);
}
