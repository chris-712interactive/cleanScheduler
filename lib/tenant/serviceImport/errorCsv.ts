import { escapeCsvCell } from '@/lib/tenant/customerImport/errorCsv';
import type { ServiceImportIssue } from '@/lib/tenant/serviceImport/types';

export function buildServiceImportErrorCsv(issues: ServiceImportIssue[]): string {
  const lines = [['Row', 'Name', 'Reason'].map(escapeCsvCell).join(',')];
  for (const issue of issues) {
    lines.push(
      [issue.sourceRow == null ? '' : String(issue.sourceRow), issue.name, issue.reason]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function buildServiceImportTemplateCsv(): string {
  return [
    'Name,Previous system ID,Description,Property kind,Duration minutes,Crew size,Pricing type,Price,Square foot rate,Bedroom rate,Bathroom rate,Frequency',
    '',
  ].join('\r\n');
}
