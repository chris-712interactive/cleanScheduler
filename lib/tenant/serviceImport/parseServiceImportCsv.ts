import { parseCsvTable } from '@/lib/csv/parseCsv';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import type { TenantServiceSegment } from '@/lib/tenant/serviceSegment';
import {
  fieldMapFor,
  ignoredColumnsFor,
  mapServiceRows,
  parseServiceColumnMap,
  suggestServiceColumnMap,
} from '@/lib/tenant/serviceImport/columnMap';
import {
  detectServiceImportSource,
  mappingNoteFor,
  presetColumnMap,
} from '@/lib/tenant/serviceImport/profiles';
import {
  SERVICE_IMPORT_MAX_ROWS,
  type ParsedServiceCsv,
  type ServiceImportMappingMode,
  type ServiceImportSource,
  type ServiceImportSourceChoice,
} from '@/lib/tenant/serviceImport/types';

export { parseServiceColumnMap };

export function parseServiceImportCsv(
  text: string,
  options: {
    source?: ServiceImportSourceChoice;
    mappingMode?: ServiceImportMappingMode;
    columnMap?: ReturnType<typeof parseServiceColumnMap>;
    defaultPropertyKind: CustomerPropertyKind;
    serviceSegment: TenantServiceSegment;
  },
): { ok: true; parsed: ParsedServiceCsv } | { ok: false; error: string } {
  const sourceChoice = options.source ?? 'auto';
  const mappingMode = options.mappingMode ?? 'preset';
  const table = parseCsvTable(text);
  if (table.headers.length === 0 || table.headers.every((header) => !header.trim())) {
    return { ok: false, error: 'That file has no header row.' };
  }
  const dataRows = table.rows.filter((row) => row.some((cell) => cell.trim()));
  if (dataRows.length === 0) {
    return { ok: false, error: 'That file has a header row but no services.' };
  }
  if (dataRows.length > SERVICE_IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: `That file has ${dataRows.length} rows. Imports are limited to ${SERVICE_IMPORT_MAX_ROWS} rows.`,
    };
  }

  const detected = detectServiceImportSource(table.headers);
  const source: ServiceImportSource = sourceChoice === 'auto' ? detected : sourceChoice;
  if (mappingMode !== 'custom' && sourceChoice === 'jobber' && detected !== 'jobber') {
    return {
      ok: false,
      error:
        'This file does not look like a Jobber price book. Choose Spreadsheet and map the columns yourself.',
    };
  }
  if (mappingMode !== 'custom' && sourceChoice === 'housecall' && detected !== 'housecall') {
    return {
      ok: false,
      error:
        'This file does not look like a Housecall Pro price book. Choose Spreadsheet and map the columns yourself.',
    };
  }

  const customMap =
    mappingMode === 'custom'
      ? (options.columnMap ?? parseServiceColumnMap('') ?? suggestServiceColumnMap(table.headers))
      : null;
  if (mappingMode === 'custom' && customMap && !customMap.name) {
    return { ok: false, error: 'Choose a Name column before previewing.' };
  }

  const map = customMap ?? presetColumnMap(table.headers, source);
  if (!map.name) {
    return { ok: false, error: 'That file needs a Name column.' };
  }
  const drafts = mapServiceRows({
    headers: table.headers,
    rows: dataRows,
    map,
    source,
    defaultPropertyKind: options.defaultPropertyKind,
    serviceSegment: options.serviceSegment,
  });
  return {
    ok: true,
    parsed: {
      source,
      drafts,
      headers: table.headers,
      fieldMap: fieldMapFor(table.headers, map),
      ignoredColumns: ignoredColumnsFor(table.headers),
      mappingNote:
        mappingMode === 'custom'
          ? 'Custom column choices are in use. Only the columns you selected are imported.'
          : mappingNoteFor(source),
      mappingMode,
    },
  };
}
