import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function read(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), 'utf8');
}

describe('invoice write UI gates', () => {
  it('hides New invoice without invoice manage permission', () => {
    const source = read('app/tenant/billing/invoices/page.tsx');
    expect(source).toContain('canManageCustomerInvoices(permissions)');
    expect(source).toContain('{canManageInvoices ? (');
    expect(source).toContain('New invoice');
    expect(source).toContain('Create invoice');
  });

  it('hides invoice-detail send and record payment without invoice manage, and payment setup without billing.manage', () => {
    const source = read('app/tenant/billing/invoices/[id]/page.tsx');
    expect(source).toContain("hasPermission(permissions, 'billing.manage')");
    expect(source).toContain('canManageInvoices');
    expect(source).toContain('{canManageInvoices ? (');
    expect(source).toContain('Send invoice email');
    expect(source).toContain('Open payment setup');
    expect(source).toContain('remaining > 0 && canManageInvoices');
    expect(source).toContain('RecordInvoicePaymentForm');
  });
});
