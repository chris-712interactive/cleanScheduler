import { findHeaderIndex, headerCell } from '@/lib/csv/parseCsv';
import {
  collapseWhitespace,
  firstNormalizedPhone,
  parseEmailList,
} from '@/lib/tenant/customerImport/normalize';
import { displayPersonName } from '@/lib/tenant/employeeImport/names';
import {
  EMPLOYEE_IMPORT_FIELDS,
  type EmployeeImportColumnMap,
  type EmployeeImportDraft,
  type EmployeeImportFieldKey,
} from '@/lib/tenant/employeeImport/types';

const HEADER_ALIASES: Record<EmployeeImportFieldKey, string[]> = {
  fullName: ['Full name', 'Full Name', 'Name', 'Employee', 'Cleaner', 'Display Name'],
  firstName: ['First name', 'First Name'],
  lastName: ['Last name', 'Last name', 'Last Name'],
  email: ['Email', 'E-mail', 'Email Address', 'Work Email'],
  phone: ['Phone', 'Mobile', 'Mobile Phone', 'Cell'],
  importedEmployeeId: ['Employee id', 'Employee ID', 'Employee Id', 'Staff ID', 'Cleaner ID', 'ID'],
  status: ['Status', 'Employee Status', 'Active'],
};

export function suggestEmployeeColumnMap(headers: string[]): EmployeeImportColumnMap {
  const map: EmployeeImportColumnMap = {};
  for (const field of EMPLOYEE_IMPORT_FIELDS) {
    for (const name of HEADER_ALIASES[field.key]) {
      if (findHeaderIndex(headers, name) >= 0) {
        map[field.key] = name;
        break;
      }
    }
  }
  return map;
}

export function parseEmployeeColumnMap(raw: string): EmployeeImportColumnMap | null {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const map: EmployeeImportColumnMap = {};
    for (const field of EMPLOYEE_IMPORT_FIELDS) {
      const value = parsed[field.key];
      if (typeof value === 'string' && value.trim()) map[field.key] = value.trim();
    }
    return map;
  } catch {
    return null;
  }
}

export function employeeFieldMappings(map: EmployeeImportColumnMap) {
  return EMPLOYEE_IMPORT_FIELDS.filter((field) => map[field.key]).map((field) => ({
    key: field.key,
    label: field.label,
    header: map[field.key]!,
  }));
}

export function employeeColumnReport(
  headers: string[],
  map: EmployeeImportColumnMap,
): { mappedColumns: string[]; ignoredColumns: string[] } {
  const mapped = new Set(
    Object.values(map)
      .filter((value): value is string => Boolean(value))
      .map((value) => value.trim().toLowerCase()),
  );
  return {
    mappedColumns: headers.filter((header) => mapped.has(header.trim().toLowerCase())),
    ignoredColumns: headers.filter((header) => !mapped.has(header.trim().toLowerCase())),
  };
}

function cell(headers: string[], row: string[], header: string | undefined): string {
  if (!header) return '';
  return headerCell(headers, row, header);
}

export function mapEmployeeRows(
  headers: string[],
  rows: string[][],
  map: EmployeeImportColumnMap,
): EmployeeImportDraft[] {
  return rows.map((row, index) => {
    const firstName = collapseWhitespace(cell(headers, row, map.firstName)) || null;
    const lastName = collapseWhitespace(cell(headers, row, map.lastName)) || null;
    const fullName = displayPersonName({
      fullName: collapseWhitespace(cell(headers, row, map.fullName)) || null,
      firstName,
      lastName,
    });
    return {
      sourceRow: index + 2,
      fullName,
      firstName,
      lastName,
      email: parseEmailList(cell(headers, row, map.email)).primary,
      phone: firstNormalizedPhone([cell(headers, row, map.phone)]),
      importedEmployeeId: collapseWhitespace(cell(headers, row, map.importedEmployeeId)) || null,
      statusRaw: collapseWhitespace(cell(headers, row, map.status)) || null,
      selected: true,
    };
  });
}
