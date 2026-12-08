import type { CustomerImportIssue } from '@/lib/tenant/customerImport/types';

/** Spreadsheet formula injection guard for a cell written into a downloaded CSV. */
export function guardCsvFormula(value: string): string {
  if (/^[=+\-@\t\r]/.test(value)) return `'${value}`;
  return value;
}

export function escapeCsvCell(value: string): string {
  const guarded = guardCsvFormula(value.replace(/\r\n/g, '\n').replace(/\r/g, '\n'));
  if (/[",\n]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`;
  return guarded;
}

export function buildCustomerImportErrorCsv(issues: CustomerImportIssue[]): string {
  const lines = [['Row', 'Name', 'Email', 'Reason'].map(escapeCsvCell).join(',')];
  for (const issue of issues) {
    lines.push(
      [
        issue.sourceRow == null ? '' : String(issue.sourceRow),
        issue.name,
        issue.email ?? '',
        issue.reason,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
