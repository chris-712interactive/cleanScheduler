import { findHeaderIndex } from '@/lib/csv/parseCsv';
import {
  columnMapFromHeaders,
  columnReport,
  fieldMappings,
  mapRowsWithColumnMap,
  suggestColumnMap,
} from '@/lib/tenant/customerImport/columnMap';
import type {
  CustomerImportColumnMap,
  CustomerImportDraft,
  CustomerImportFieldMapping,
} from '@/lib/tenant/customerImport/types';

const FIRST_NAME_HEADERS = ['First Name', 'First name', 'first_name', 'Given Name'];
const FULL_NAME_HEADERS = ['Name', 'Full Name', 'Display Name', 'Client Name', 'Customer Name'];

function hasHeader(headers: string[], names: string[]): boolean {
  return names.some((name) => findHeaderIndex(headers, name) >= 0);
}

export function isGenericCustomerCsv(headers: string[]): boolean {
  return hasHeader(headers, FIRST_NAME_HEADERS) || hasHeader(headers, FULL_NAME_HEADERS);
}

export function genericColumnMap(
  headers: string[],
  columnMap: CustomerImportColumnMap | null,
): CustomerImportColumnMap {
  if (columnMap) return columnMapFromHeaders(headers, columnMap);
  return suggestColumnMap(headers);
}

export function genericFieldMap(
  headers: string[],
  columnMap: CustomerImportColumnMap | null,
): CustomerImportFieldMapping[] {
  return fieldMappings(genericColumnMap(headers, columnMap));
}

export function genericColumnReport(
  headers: string[],
  columnMap: CustomerImportColumnMap | null = null,
): { mappedColumns: string[]; ignoredColumns: string[] } {
  return columnReport(headers, genericColumnMap(headers, columnMap));
}

export function mapGenericRows(
  headers: string[],
  rows: string[][],
  columnMap: CustomerImportColumnMap | null = null,
): CustomerImportDraft[] {
  return mapRowsWithColumnMap(headers, rows, genericColumnMap(headers, columnMap), 'generic');
}
