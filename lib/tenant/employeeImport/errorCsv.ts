import { escapeCsvCell } from '@/lib/tenant/customerImport/errorCsv';
import type { EmployeeImportIssue } from '@/lib/tenant/employeeImport/types';

export function buildEmployeeImportErrorCsv(issues: EmployeeImportIssue[]): string {
  const lines = [['Row', 'Name', 'Email', 'Reason'].map(escapeCsvCell).join(',')];
  for (const issue of issues) {
    lines.push(
      [
        issue.sourceRow == null ? '' : String(issue.sourceRow),
        issue.name,
        issue.email,
        issue.reason,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function buildEmployeeImportTemplateCsv(): string {
  return 'Full name,First name,Last name,Email,Phone,Employee id,Status\r\n';
}
