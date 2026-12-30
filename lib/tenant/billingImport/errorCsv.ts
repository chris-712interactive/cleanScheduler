import { escapeCsvCell } from '@/lib/tenant/customerImport/errorCsv';
import type { BillingImportIssue, BillingImportKind } from '@/lib/tenant/billingImport/types';

export function buildBillingImportErrorCsv(issues: BillingImportIssue[]): string {
  const lines = [['Row', 'Number', 'Reason'].map(escapeCsvCell).join(',')];
  for (const issue of issues) {
    lines.push(
      [issue.sourceRow == null ? '' : String(issue.sourceRow), issue.name, issue.reason]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function buildBillingImportTemplateCsv(kind: BillingImportKind): string {
  if (kind === 'quote') {
    return [
      'Quote number,Customer ID,Customer name,Customer email,Customer phone,Service street,Service ZIP,Status,Title,Total,Tax,Discount,Required deposit,Collected deposit,Expiry,Created date,Currency',
      '',
    ].join('\r\n');
  }
  return [
    'Invoice number,Customer ID,Customer name,Customer email,Customer phone,Service street,Service ZIP,Status,Title,Total,Remaining balance,Previous payments,Due date,Tax,Discount,Created date,Currency',
    '',
  ].join('\r\n');
}
