import { escapeCsvCell } from '@/lib/tenant/customerImport/errorCsv';
import type { ScheduleImportIssue } from '@/lib/tenant/scheduleImport/types';

export function buildScheduleImportErrorCsv(issues: ScheduleImportIssue[]): string {
  const lines = [['Row', 'Customer', 'Title', 'Reason'].map(escapeCsvCell).join(',')];
  for (const issue of issues) {
    lines.push(
      [
        issue.sourceRow == null ? '' : String(issue.sourceRow),
        issue.customer,
        issue.title,
        issue.reason,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
