import { parseCsvTable } from '@/lib/csv/parseCsv';
import {
  employeeColumnReport,
  employeeFieldMappings,
  mapEmployeeRows,
  parseEmployeeColumnMap,
  suggestEmployeeColumnMap,
} from '@/lib/tenant/employeeImport/columnMap';
import {
  EMPLOYEE_IMPORT_MAX_ROWS,
  type EmployeeImportColumnMap,
  type ParsedEmployeeCsv,
} from '@/lib/tenant/employeeImport/types';

export { parseEmployeeColumnMap };

export function parseEmployeeImportCsv(
  text: string,
  columnMap: EmployeeImportColumnMap | null = null,
): { ok: true; parsed: ParsedEmployeeCsv } | { ok: false; error: string } {
  const table = parseCsvTable(text);
  if (table.headers.length === 0 || table.headers.every((header) => !header.trim())) {
    return { ok: false, error: 'That file has no header row.' };
  }
  const dataRows = table.rows.filter((row) => row.some((cell) => cell.trim()));
  if (dataRows.length === 0) {
    return { ok: false, error: 'That file has a header row but no people.' };
  }
  if (dataRows.length > EMPLOYEE_IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: `That file has ${dataRows.length} rows. Imports are limited to ${EMPLOYEE_IMPORT_MAX_ROWS} rows.`,
    };
  }
  const map = columnMap ?? suggestEmployeeColumnMap(table.headers);
  const report = employeeColumnReport(table.headers, map);
  return {
    ok: true,
    parsed: {
      drafts: mapEmployeeRows(table.headers, dataRows, map),
      headers: table.headers,
      fieldMap: employeeFieldMappings(map),
      mappedColumns: report.mappedColumns,
      ignoredColumns: report.ignoredColumns,
    },
  };
}
