import { findHeaderIndex } from '@/lib/csv/parseCsv';
import { isHousecallJobsExport } from '@/lib/tenant/customerImport/profiles/housecallPro';
import {
  billingFieldMappings,
  suggestBillingColumnMap,
} from '@/lib/tenant/billingImport/columnMap';
import type {
  BillingImportColumnMap,
  BillingImportFieldMapping,
  BillingImportKind,
  BillingImportSource,
} from '@/lib/tenant/billingImport/types';

export function isJobberQuotesExport(headers: string[]): boolean {
  return findHeaderIndex(headers, 'Quote #') >= 0 && findHeaderIndex(headers, 'Total ($)') >= 0;
}

export function isJobberInvoicesExport(headers: string[]): boolean {
  return findHeaderIndex(headers, 'Invoice #') >= 0 && findHeaderIndex(headers, 'Balance ($)') >= 0;
}

export function isHousecallEstimatesExport(headers: string[]): boolean {
  return (
    findHeaderIndex(headers, 'Invoice') >= 0 &&
    (findHeaderIndex(headers, 'Estimate') >= 0 || findHeaderIndex(headers, 'Estimate #') >= 0)
  );
}

export function detectBillingImportSource(
  kind: BillingImportKind,
  headers: string[],
): BillingImportSource {
  if (kind === 'quote' && isJobberQuotesExport(headers)) return 'jobber';
  if (kind === 'invoice' && isJobberInvoicesExport(headers)) return 'jobber';
  if (kind === 'invoice' && isHousecallJobsExport(headers)) return 'housecall';
  if (kind === 'quote' && isHousecallEstimatesExport(headers)) return 'housecall';
  if (isHousecallJobsExport(headers) && kind === 'invoice') return 'housecall';
  return 'generic';
}

export function sourceLabel(source: BillingImportSource): string {
  if (source === 'jobber') return 'Jobber';
  if (source === 'housecall') return 'Housecall Pro';
  return 'Spreadsheet';
}

export function mappingNoteFor(source: BillingImportSource, kind: BillingImportKind): string {
  if (source === 'jobber' && kind === 'quote') {
    return 'Mapped as a Jobber quotes report. Customer email uses Client email, not Sent to.';
  }
  if (source === 'jobber' && kind === 'invoice') {
    return 'Mapped as a Jobber invoices report. Deposit is not subtracted again; the remaining balance is used.';
  }
  if (source === 'housecall' && kind === 'invoice') {
    return 'Mapped as a Housecall Pro jobs export. Only finished jobs with a remaining due amount are imported. Notes stay private and are ignored.';
  }
  if (source === 'housecall' && kind === 'quote') {
    return 'Mapped as a Housecall Pro estimates export. Notes stay private and are ignored.';
  }
  return `Mapped as a ${kind} spreadsheet. Match the columns if a header was missed.`;
}

export function presetColumnMap(
  kind: BillingImportKind,
  headers: string[],
): BillingImportColumnMap {
  return suggestBillingColumnMap(kind, headers);
}

export function fieldMapFor(
  kind: BillingImportKind,
  headers: string[],
  map: BillingImportColumnMap,
): BillingImportFieldMapping[] {
  return billingFieldMappings(kind, headers, map);
}

export function ignoredColumnsFor(headers: string[], map: BillingImportColumnMap): string[] {
  const used = new Set(
    Object.values(map)
      .filter((value): value is string => Boolean(value))
      .map((value) => value.trim().toLowerCase()),
  );
  return headers.filter((header) => header.trim() && !used.has(header.trim().toLowerCase()));
}
