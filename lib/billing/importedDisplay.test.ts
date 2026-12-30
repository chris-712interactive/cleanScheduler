import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatInvoiceReference } from '@/lib/billing/formatInvoiceReference';
import { invoiceCheckoutName } from '@/lib/billing/importedInvoiceFields';
import { collidingImportedRefs, quoteDisplayLabel } from '@/lib/billing/importedQuoteFields';
import { collectedPaymentCents } from '@/lib/billing/importedPaymentQuery';
import { getQuoteBoardCardDisplay } from '@/lib/tenant/quoteBoardCardDisplay';
import type { QuoteListEmbedRow } from '@/lib/tenant/quoteEmbedTypes';

describe('imported document display', () => {
  it('shows the old invoice number on checkout names and keeps native text', () => {
    expect(
      invoiceCheckoutName({
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        title: 'Kitchen',
        imported_invoice_id: '0042',
      }),
    ).toBe('0042');
    expect(
      invoiceCheckoutName({
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        title: 'Kitchen',
      }),
    ).toBe('Kitchen');
    expect(
      invoiceCheckoutName({
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        title: '',
      }),
    ).toBe('Invoice');
    expect(
      formatInvoiceReference('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'Kitchen', '0042', 'Jobber'),
    ).toBe('0042 · Jobber');
  });

  it('shows and searches the old quote number, and names the source on a collision', () => {
    expect(quoteDisplayLabel({ title: 'Weekly clean', importedQuoteId: 'Q-19' })).toBe(
      'Weekly clean · Quote Q-19',
    );
    expect(quoteDisplayLabel({ title: 'Weekly clean' })).toBe('Weekly clean');
    expect(
      collidingImportedRefs([
        { importedId: 'Q-19', source: 'jobber' },
        { importedId: 'Q-19', source: 'housecall' },
      ]).has('Q-19'),
    ).toBe(true);
    const quote = {
      id: 'q1',
      title: 'Weekly clean',
      status: 'sent',
      amount_cents: 1000,
      currency: 'usd',
      created_at: '2026-01-15T12:00:00.000Z',
      customer_id: 'c1',
      property_id: null,
      quote_group_id: 'g1',
      version_number: 1,
      is_locked: false,
      superseded_by_quote_id: null,
      pipeline_stage_id: null,
      valid_until: null,
      imported_quote_id: 'Q-19',
      imported_source: 'jobber',
      importedSourceCollision: true,
      customers: {
        customer_identities: { first_name: 'Avery', last_name: 'Owner', full_name: 'Avery Owner' },
      },
      tenant_customer_properties: null,
    } as unknown as QuoteListEmbedRow;
    expect(getQuoteBoardCardDisplay(quote).serviceLine).toContain('Q-19');
    expect(getQuoteBoardCardDisplay(quote).serviceLine).toContain('Jobber');
  });

  it('keeps imported payments out of collected totals', () => {
    expect(
      collectedPaymentCents([
        { amount_cents: 5000, is_imported_payment: true },
        { amount_cents: 2500, is_imported_payment: false },
      ]),
    ).toBe(2500);
  });

  it('requires owner or admin for imported invoice reminders', () => {
    const source = readFileSync(
      join(process.cwd(), 'app/tenant/billing/importedInvoiceReminderActions.ts'),
      'utf8',
    );
    expect(source).toContain("tenantRoleError(membership.role, 'admin')");
    expect(source).toContain("denyUnlessMembershipPermission(membership, 'billing.manage')");
  });

  it('uses imported numbers on customer invoice, guest pay, and checkout flows', () => {
    const files = [
      'app/customer/invoices/[id]/page.tsx',
      'app/pay/[token]/page.tsx',
      'app/tenant/billing/invoiceCheckoutActions.ts',
      'app/customer/invoices/invoicePayCheckoutActions.ts',
      'app/pay/[token]/actions.ts',
    ];
    for (const file of files) {
      const source = readFileSync(join(process.cwd(), file), 'utf8');
      expect(source).toMatch(/invoiceCheckoutName|imported_invoice_id/);
    }
  });
});
