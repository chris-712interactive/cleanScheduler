import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canImportTenantInvoices, canImportTenantQuotes } from '@/lib/tenant/billingImport/access';
import { parseStrictMoneyCents } from '@/lib/tenant/billingImport/parseMoney';
import { parseBillingImportCsv } from '@/lib/tenant/billingImport/parseBillingImportCsv';
import { disposeBillingImportDrafts } from '@/lib/tenant/billingImport/matchExisting';
import { jobberQuoteTotalIsUncertain } from '@/lib/tenant/billingImport/jobberQuoteTotals';
import {
  invoiceAmounts,
  decideQuoteStatus,
  decideInvoiceStatus,
} from '@/lib/tenant/billingImport/status';
import { parseDateValue, suggestBillingColumnMap } from '@/lib/tenant/billingImport/columnMap';
import { formatInvoiceReference } from '@/lib/billing/formatInvoiceReference';
import type { BillingCustomer } from '@/lib/tenant/billingImport/matchExisting';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';

const permissions = new Set<PermissionKey>(['quotes.manage', 'billing.manage', 'customers.manage']);

const customer: BillingCustomer = {
  customerId: 'cust-1',
  externalRef: 'C-100',
  email: 'avery.owner@example.test',
  phone: '+15555550100',
  firstName: 'Avery',
  lastName: 'Owner',
  status: 'active',
  displayName: 'Avery Owner',
  eligibleForQuote: true,
  consultationBlocked: false,
  properties: [
    {
      propertyId: 'prop-1',
      addressLine1: '10 Oak Street',
      postalCode: '19103',
      isPrimary: true,
    },
  ],
};

function parseQuotes(csv: string, source: 'jobber' | 'housecall' | 'generic' = 'generic') {
  return parseBillingImportCsv(csv, { kind: 'quote', source });
}

function parseInvoices(csv: string, source: 'jobber' | 'housecall' | 'generic' = 'generic') {
  return parseBillingImportCsv(csv, { kind: 'invoice', source });
}

describe('quotes and invoices CSV import', () => {
  it('parses money strictly and rejects malformed amounts', () => {
    expect(parseStrictMoneyCents('12.50')).toEqual({ ok: true, cents: 1250 });
    expect(parseStrictMoneyCents('')).toEqual({ ok: true, cents: null });
    expect(parseStrictMoneyCents('twelve')).toMatchObject({ ok: false });
  });

  it('keeps the Jobber quote total rule in one place', () => {
    expect(
      jobberQuoteTotalIsUncertain({
        source: 'jobber',
        taxCents: 500,
        discountCents: null,
        taxPercent: null,
      }),
    ).toBe(true);
    expect(
      jobberQuoteTotalIsUncertain({
        source: 'generic',
        taxCents: 500,
        discountCents: 100,
        taxPercent: null,
      }),
    ).toBe(false);
    const parsed = parseQuotes(
      [
        'Quote #,Client name,Client email address,Status,Total ($),Discount ($)',
        'Q-19,Avery Owner,avery.owner@example.test,Awaiting response,200.00,15.00',
      ].join('\n'),
      'jobber',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeBillingImportDrafts({
      kind: 'quote',
      source: 'jobber',
      drafts: parsed.parsed.drafts,
      customers: [customer],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(rows[0]?.action).toBe('create');
    expect(rows[0]?.draft.selected).toBe(false);
    expect(rows[0]?.skipReason).toMatch(/Jobber/);
    expect(rows[0]?.draft.warnings.join(' ')).toMatch(/\$200\.00/);
    const checked = disposeBillingImportDrafts({
      kind: 'quote',
      source: 'jobber',
      drafts: parsed.parsed.drafts.map((draft) => ({
        ...draft,
        selected: true,
        explicitSelected: true,
      })),
      customers: [customer],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(checked[0]?.action).toBe('create');
    expect(checked[0]?.draft.selected).toBe(true);
  });

  it('imports awaiting Jobber quotes as sent and skips collected deposits', () => {
    expect(
      decideQuoteStatus({
        source: 'jobber',
        statusRaw: 'Awaiting response',
        validUntil: null,
        includeDraftQuotes: false,
        saveAsDrafts: false,
      }),
    ).toMatchObject({ action: 'import', status: 'sent' });
    const parsed = parseQuotes(
      [
        'Quote number,Customer name,Customer email,Status,Total,Collected deposit',
        'Q-20,Avery Owner,avery.owner@example.test,sent,180.00,50.00',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeBillingImportDrafts({
      kind: 'quote',
      source: 'generic',
      drafts: parsed.parsed.drafts,
      customers: [customer],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(rows[0]?.skipReason).toMatch(/collected deposit/);
  });

  it('records previous payments from total and remaining balance', () => {
    expect(invoiceAmounts({ totalCents: 20000, balanceCents: 7500, paidCents: null })).toEqual({
      ok: true,
      remainingCents: 7500,
      paidCents: 12500,
    });
    expect(
      invoiceAmounts({ totalCents: 20000, balanceCents: 7500, paidCents: 10000 }),
    ).toMatchObject({ ok: false });
    const parsed = parseInvoices(
      [
        'Invoice #,Client name,Client email,Status,Total ($),Balance ($),Due date',
        'INV-0042,Avery Owner,avery.owner@example.test,Awaiting payment,200.00,75.00,2026-01-15',
      ].join('\n'),
      'jobber',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeBillingImportDrafts({
      kind: 'invoice',
      source: 'jobber',
      drafts: parsed.parsed.drafts,
      customers: [customer],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(rows[0]?.action).toBe('create');
    expect(rows[0]?.paidCents).toBe(12500);
    expect(rows[0]?.remainingCents).toBe(7500);
  });

  it('skips ambiguous customers and flags every conflicting duplicate', () => {
    const twin = { ...customer, customerId: 'cust-2', email: 'avery.owner@example.test' };
    const parsed = parseQuotes(
      [
        'Quote number,Customer email,Status,Total',
        'Q-1,avery.owner@example.test,sent,100',
        'Q-2,avery.owner@example.test,sent,110',
        'Q-2,avery.owner@example.test,sent,120',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const ambiguous = disposeBillingImportDrafts({
      kind: 'quote',
      source: 'generic',
      drafts: [parsed.parsed.drafts[0]!],
      customers: [customer, twin],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(ambiguous[0]?.skipReason).toMatch(/More than one customer/);
    const conflicts = disposeBillingImportDrafts({
      kind: 'quote',
      source: 'generic',
      drafts: parsed.parsed.drafts.slice(1),
      customers: [customer],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(conflicts[0]?.action).toBe('skip');
    expect(conflicts[1]?.action).toBe('skip');
  });

  it('skips a re-import and reports a changed balance', () => {
    const parsed = parseInvoices(
      [
        'Invoice number,Customer email,Status,Total,Remaining balance,Due date',
        '0042,avery.owner@example.test,open,200,75,2026-01-15',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeBillingImportDrafts({
      kind: 'invoice',
      source: 'generic',
      drafts: parsed.parsed.drafts,
      customers: [customer],
      importedQuotes: [],
      importedInvoices: [
        {
          id: 'inv-1',
          importedInvoiceId: '0042',
          importedSource: 'generic',
          amountCents: 20000,
          amountPaidCents: 5000,
          customerId: 'cust-1',
          title: 'Imported invoice',
          dueDate: '2026-01-15',
          status: 'open',
        },
      ],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(rows[0]?.skipReason).toMatch(/saved balance differs/);
  });

  it('treats Housecall Pro Done jobs and Finished timestamps as finished', () => {
    expect(
      decideInvoiceStatus({
        source: 'housecall',
        statusRaw: 'open',
        jobStatus: 'Done',
        finished: '2026-01-15 10:00:00',
        paymentStatus: null,
        invoiceSent: 'yes',
        remainingCents: 5000,
      }),
    ).toMatchObject({ action: 'import' });
    expect(
      decideInvoiceStatus({
        source: 'housecall',
        statusRaw: 'open',
        jobStatus: 'Scheduled',
        finished: 'false',
        paymentStatus: null,
        invoiceSent: 'yes',
        remainingCents: 5000,
      }),
    ).toMatchObject({ action: 'skip' });
  });

  it('maps Housecall Pro Due to the balance and stores date-only values at noon UTC', () => {
    const map = suggestBillingColumnMap('invoice', [
      'Invoice',
      'Customer',
      'Due',
      'Total',
      'Job Status',
    ]);
    expect(map.balance).toBe('Due');
    expect(map.dueDate).toBeUndefined();
    expect(parseDateValue('150')).toBeNull();
    expect(parseDateValue('2026-01-15')).toBe('2026-01-15T12:00:00.000Z');
    const parsed = parseInvoices(
      [
        'Invoice,Customer,Email,Due,Total,Job Status,Finished,Invoice Sent',
        'H-1,Avery Owner,avery.owner@example.test,150,150,Done,2026-01-15 09:00:00,yes',
      ].join('\n'),
      'housecall',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.balanceCents).toBe(15000);
    expect(parsed.parsed.drafts[0]?.dueDate).toBeNull();
    const rows = disposeBillingImportDrafts({
      kind: 'invoice',
      source: 'housecall',
      drafts: parsed.parsed.drafts,
      customers: [customer],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(rows[0]?.skipReason).toMatch(/due-date rule/);
    const withRule = disposeBillingImportDrafts({
      kind: 'invoice',
      source: 'housecall',
      drafts: parsed.parsed.drafts,
      customers: [customer],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: 14 },
    });
    expect(withRule[0]?.action).toBe('create');
    expect(withRule[0]?.draft.warnings.join(' ')).toMatch(/Due date set to/);
  });

  it('detects conflicting duplicates even when a row is unchecked', () => {
    const parsed = parseQuotes(
      [
        'Quote number,Customer email,Status,Total',
        'Q-2,avery.owner@example.test,sent,110',
        'Q-2,avery.owner@example.test,sent,120',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const drafts = parsed.parsed.drafts.map((draft, index) =>
      index === 1 ? { ...draft, selected: false } : draft,
    );
    const rows = disposeBillingImportDrafts({
      kind: 'quote',
      source: 'generic',
      drafts,
      customers: [customer],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(rows[0]?.skipReason).toMatch(/conflicts/);
  });

  it('imports a matched customer with no property when the row has no address', () => {
    const parsed = parseQuotes(
      ['Quote number,Customer email,Status,Total', 'Q-40,avery.owner@example.test,sent,90'].join(
        '\n',
      ),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeBillingImportDrafts({
      kind: 'quote',
      source: 'generic',
      drafts: parsed.parsed.drafts,
      customers: [{ ...customer, properties: [] }],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(rows[0]?.action).toBe('create');
    expect(rows[0]?.matchedPropertyId).toBeNull();
  });

  it('shows imported invoice numbers including leading zeros', () => {
    expect(formatInvoiceReference('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'Kitchen', '0042')).toBe(
      '0042',
    );
    expect(formatInvoiceReference('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'Kitchen')).toBe(
      'INV-AAAAAA',
    );
  });

  it('keeps a consultation-blocked quote selected after the office checks it', () => {
    const parsed = parseQuotes(
      ['Quote number,Customer email,Status,Total', 'Q-30,avery.owner@example.test,sent,180'].join(
        '\n',
      ),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const blocked = { ...customer, consultationBlocked: true };
    const unchecked = disposeBillingImportDrafts({
      kind: 'quote',
      source: 'generic',
      drafts: parsed.parsed.drafts,
      customers: [blocked],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(unchecked[0]?.draft.selected).toBe(false);
    const checked = disposeBillingImportDrafts({
      kind: 'quote',
      source: 'generic',
      drafts: parsed.parsed.drafts.map((draft) => ({
        ...draft,
        selected: true,
        explicitSelected: true,
      })),
      customers: [blocked],
      importedQuotes: [],
      importedInvoices: [],
      nativeQuotes: [],
      nativeInvoices: [],
      options: { saveQuotesAsDrafts: false, includeDraftQuotes: false, dueDateDays: null },
    });
    expect(checked[0]?.action).toBe('create');
    expect(checked[0]?.draft.selected).toBe(true);
    expect(checked[0]?.importStatus).toBe('draft');
  });

  it('denies field employees and requires the matching permissions', () => {
    expect(canImportTenantQuotes('owner', permissions)).toBe(true);
    expect(canImportTenantInvoices('admin', permissions)).toBe(true);
    expect(canImportTenantQuotes('employee', permissions)).toBe(false);
    expect(canImportTenantInvoices('viewer', permissions)).toBe(false);
  });

  it('does not send notifications, webhooks, Stripe, or QuickBooks from import code', () => {
    const files = [
      'lib/tenant/billingImport/commit.ts',
      'app/tenant/billingImportActions.ts',
      'supabase/migrations/0185_quotes_invoices_import.sql',
    ];
    for (const file of files) {
      const source = readFileSync(join(process.cwd(), file), 'utf8');
      expect(source).not.toMatch(
        /sendTransactionalEmail|sendTransactionalSms|emitInvoiceWebhook|createOrReuseInvoicePayToken|afterInvoicePaymentRecorded|stripe\.checkout/,
      );
    }
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/0185_quotes_invoices_import.sql'),
      'utf8',
    );
    expect(sql).toContain('if new.imported_invoice_id is not null then');
    expect(sql).toContain('i.imported_invoice_id is null');
    const reminders = readFileSync(join(process.cwd(), 'lib/billing/invoiceReminders.ts'), 'utf8');
    expect(reminders).toContain('imported_reminders_enabled');
    const collections = readFileSync(
      join(process.cwd(), 'lib/reports/collectionsSummaryReport.ts'),
      'utf8',
    );
    expect(collections).toContain("eq('is_imported_payment', false)");
  });
});
