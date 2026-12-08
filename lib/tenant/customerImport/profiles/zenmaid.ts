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

/**
 * Headers named in ZenMaid's own help center as contact-export columns:
 * Customer ID, First Name, Created On
 * (zenmaid.com/answers/en/articles/6421548)
 * Full Name, Type, Most Recent Clean
 * (zenmaid.com/answers/en/articles/9764809)
 * Email, phone, and address headers are not published there.
 */
export function isZenmaidContactExport(headers: string[]): boolean {
  const hasId = findHeaderIndex(headers, 'Customer ID') >= 0;
  if (!hasId) return false;
  if (findHeaderIndex(headers, 'Most Recent Clean') >= 0) return true;
  return (
    findHeaderIndex(headers, 'Created On') >= 0 &&
    findHeaderIndex(headers, 'Full Name') >= 0 &&
    findHeaderIndex(headers, 'Type') >= 0
  );
}

export function suggestZenmaidColumnMap(headers: string[]): CustomerImportColumnMap {
  const suggested = suggestColumnMap(headers);
  if (findHeaderIndex(headers, 'Customer ID') >= 0) suggested.externalId = 'Customer ID';
  if (findHeaderIndex(headers, 'First Name') >= 0) suggested.firstName = 'First Name';
  if (findHeaderIndex(headers, 'Full Name') >= 0) suggested.fullName = 'Full Name';
  if (findHeaderIndex(headers, 'Type') >= 0) suggested.status = 'Type';
  return suggested;
}

export function zenmaidFieldMap(
  headers: string[],
  columnMap: CustomerImportColumnMap | null,
): CustomerImportFieldMapping[] {
  const map = columnMap
    ? columnMapFromHeaders(headers, columnMap)
    : suggestZenmaidColumnMap(headers);
  return fieldMappings(map);
}

export function zenmaidColumnReport(
  headers: string[],
  columnMap: CustomerImportColumnMap | null,
): { mappedColumns: string[]; ignoredColumns: string[] } {
  const map = columnMap
    ? columnMapFromHeaders(headers, columnMap)
    : suggestZenmaidColumnMap(headers);
  return columnReport(headers, map);
}

export function mapZenmaidRows(
  headers: string[],
  rows: string[][],
  columnMap: CustomerImportColumnMap | null,
): CustomerImportDraft[] {
  const map = columnMap
    ? columnMapFromHeaders(headers, columnMap)
    : suggestZenmaidColumnMap(headers);
  return mapRowsWithColumnMap(headers, rows, map, 'zenmaid');
}

export const ZENMAID_MAPPING_NOTE =
  "ZenMaid's help center names Customer ID, First Name, Full Name, Type, Created On, and Most Recent Clean. It does not publish email, phone, or address headers. Map those columns if your file has them. A type that mentions Former is imported as inactive. Created On and Most Recent Clean are not stored.";
