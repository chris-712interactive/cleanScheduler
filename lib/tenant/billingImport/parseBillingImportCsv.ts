import { parseCsvTable } from '@/lib/csv/parseCsv';
import {
  fieldMapFor,
  ignoredColumnsFor,
  mappingNoteFor,
  presetColumnMap,
  detectBillingImportSource,
} from '@/lib/tenant/billingImport/profiles';
import { mapBillingRows, parseBillingColumnMap } from '@/lib/tenant/billingImport/columnMap';
import {
  BILLING_IMPORT_MAX_ROWS,
  type BillingImportKind,
  type BillingImportMappingMode,
  type BillingImportSource,
  type BillingImportSourceChoice,
  type ParsedBillingCsv,
} from '@/lib/tenant/billingImport/types';

export { parseBillingColumnMap };

export function parseBillingImportCsv(
  text: string,
  options: {
    kind: BillingImportKind;
    source?: BillingImportSourceChoice;
    mappingMode?: BillingImportMappingMode;
    columnMap?: ReturnType<typeof parseBillingColumnMap>;
  },
): { ok: true; parsed: ParsedBillingCsv } | { ok: false; error: string } {
  const table = parseCsvTable(text);
  if (table.headers.length === 0 || table.headers.every((header) => !header.trim())) {
    return { ok: false, error: 'That file has no header row.' };
  }
  const dataRows = table.rows.filter((row) => row.some((cell) => cell.trim()));
  if (dataRows.length === 0) {
    return { ok: false, error: 'That file has a header row but no documents.' };
  }
  if (dataRows.length > BILLING_IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: `That file has ${dataRows.length} rows. Imports are limited to ${BILLING_IMPORT_MAX_ROWS} rows.`,
    };
  }

  const detected = detectBillingImportSource(options.kind, table.headers);
  const source: BillingImportSource =
    options.source && options.source !== 'auto' ? options.source : detected;
  const mappingMode = options.mappingMode ?? 'preset';
  const columnMap =
    mappingMode === 'custom' && options.columnMap && Object.keys(options.columnMap).length > 0
      ? options.columnMap
      : presetColumnMap(options.kind, table.headers);

  return {
    ok: true,
    parsed: {
      kind: options.kind,
      source,
      drafts: mapBillingRows({
        kind: options.kind,
        headers: table.headers,
        rows: dataRows,
        columnMap,
      }),
      headers: table.headers,
      fieldMap: fieldMapFor(options.kind, table.headers, columnMap),
      ignoredColumns: ignoredColumnsFor(table.headers, columnMap),
      mappingNote: mappingNoteFor(source, options.kind),
      mappingMode,
    },
  };
}
