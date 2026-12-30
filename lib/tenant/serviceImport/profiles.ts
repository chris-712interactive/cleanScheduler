import { findHeaderIndex } from '@/lib/csv/parseCsv';
import { suggestServiceColumnMap } from '@/lib/tenant/serviceImport/columnMap';
import type { ServiceImportColumnMap, ServiceImportSource } from '@/lib/tenant/serviceImport/types';

export function isJobberPricebookExport(headers: string[]): boolean {
  return (
    findHeaderIndex(headers, 'Name') >= 0 &&
    (findHeaderIndex(headers, 'Unit Price') >= 0 || findHeaderIndex(headers, 'Unit Cost') >= 0) &&
    (findHeaderIndex(headers, 'Category') >= 0 || findHeaderIndex(headers, 'Taxable') >= 0)
  );
}

export function isHousecallPricebookExport(headers: string[]): boolean {
  return (
    findHeaderIndex(headers, 'Name') >= 0 &&
    (findHeaderIndex(headers, 'uuid') >= 0 ||
      findHeaderIndex(headers, 'unit_of_measure') >= 0 ||
      findHeaderIndex(headers, 'Industry') >= 0)
  );
}

export function detectServiceImportSource(headers: string[]): ServiceImportSource {
  if (isHousecallPricebookExport(headers)) return 'housecall';
  if (isJobberPricebookExport(headers)) return 'jobber';
  return 'generic';
}

export function sourceLabel(source: ServiceImportSource): string {
  if (source === 'jobber') return 'Jobber';
  if (source === 'housecall') return 'Housecall Pro';
  return 'Spreadsheet';
}

export function mappingNoteFor(source: ServiceImportSource): string {
  if (source === 'jobber') {
    return 'This looks like a Jobber price book. Service and Labor rows are imported. Material rows are skipped.';
  }
  if (source === 'housecall') {
    return 'This looks like a Housecall Pro price book. Upload the Services export. Materials are not imported.';
  }
  return 'Match each column to a field, or fill in the downloadable template.';
}

export function presetColumnMap(
  headers: string[],
  source: ServiceImportSource,
): ServiceImportColumnMap {
  const suggested = suggestServiceColumnMap(headers);
  if (source === 'housecall') {
    return {
      ...suggested,
      importedId: findHeaderIndex(headers, 'uuid') >= 0 ? 'uuid' : suggested.importedId,
      unit: findHeaderIndex(headers, 'unit_of_measure') >= 0 ? 'unit_of_measure' : suggested.unit,
    };
  }
  if (source === 'jobber') {
    return {
      ...suggested,
      price: findHeaderIndex(headers, 'Unit Price') >= 0 ? 'Unit Price' : suggested.price,
      duration:
        findHeaderIndex(headers, 'Duration Minutes') >= 0 ? 'Duration Minutes' : suggested.duration,
    };
  }
  return suggested;
}
