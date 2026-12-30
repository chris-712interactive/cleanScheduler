import { describe, expect, it, vi } from 'vitest';
import { exportTransactionsCsv } from '@/lib/billing/exportBillingCsv';
import { getVisitRelatedRecords } from '@/lib/tenant/relatedRecords';
import { generatePaymentMatchSuggestions } from '@/lib/plaid/generateMatchSuggestions';
import { invoiceCheckoutName, invoicePageTitle } from '@/lib/billing/importedInvoiceFields';
import { quoteNotificationTitle } from '@/lib/billing/importedQuoteFields';
import { parseDateValue } from '@/lib/tenant/billingImport/columnMap';

function missingColumn(column: string) {
  return { code: '42703', message: `column ${column} does not exist` };
}

describe('billing import schema fallbacks', () => {
  it('exports payment rows when imported_invoice_id is missing and throws on other errors', async () => {
    const payment = {
      amount_cents: 2500,
      method: 'cash',
      recorded_at: '2026-01-15T12:00:00.000Z',
      recorded_via: 'manual',
      tenant_invoices: {
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        title: 'Kitchen',
        customers: {
          customer_identities: {
            first_name: 'Avery',
            last_name: 'Owner',
            full_name: 'Avery Owner',
          },
        },
      },
    };
    const db = {
      from() {
        const state = { select: '' };
        const builder = {
          select(value: string) {
            state.select = value;
            return builder;
          },
          eq() {
            return builder;
          },
          order() {
            return builder;
          },
          limit() {
            if (state.select.includes('imported_invoice_id')) {
              return Promise.resolve({ data: null, error: missingColumn('imported_invoice_id') });
            }
            return Promise.resolve({ data: [payment], error: null });
          },
        };
        return builder;
      },
    };
    const csv = await exportTransactionsCsv(db as never, 'tenant-1');
    expect(csv).toContain('Avery Owner');
    expect(csv).toContain('$25.00');
    expect(csv.split('\n').length).toBeGreaterThan(1);

    const failing = {
      from() {
        const builder = {
          select() {
            return builder;
          },
          eq() {
            return builder;
          },
          order() {
            return builder;
          },
          limit() {
            return Promise.resolve({ data: null, error: { message: 'permission denied' } });
          },
        };
        return builder;
      },
    };
    await expect(exportTransactionsCsv(failing as never, 'tenant-1')).rejects.toThrow(
      'permission denied',
    );
  });

  it('keeps the completion invoice link when imported_invoice_id is missing', async () => {
    const db = {
      from(table: string) {
        const state = { select: '' };
        const builder = {
          select(value: string) {
            state.select = value;
            return builder;
          },
          eq() {
            return builder;
          },
          maybeSingle() {
            if (table === 'customers') {
              return Promise.resolve({
                data: {
                  id: 'cust-1',
                  customer_identities: {
                    first_name: 'Avery',
                    last_name: 'Owner',
                    full_name: 'Avery Owner',
                  },
                },
                error: null,
              });
            }
            if (state.select.includes('imported_invoice_id')) {
              return Promise.resolve({ data: null, error: missingColumn('imported_invoice_id') });
            }
            return Promise.resolve({
              data: { id: 'inv-1', title: 'Kitchen' },
              error: null,
            });
          },
        };
        return builder;
      },
    };
    const snapshot = await getVisitRelatedRecords(db as never, 'tenant-1', {
      id: 'visit-1',
      customer_id: 'cust-1',
      quote_id: null,
      completion_invoice_id: 'inv-1',
    });
    expect(
      snapshot.links.some(
        (link) => link.label === 'Invoice' && link.href === '/billing/invoices/inv-1',
      ),
    ).toBe(true);
  });
});

describe('native invoice and quote text', () => {
  it('keeps the previous native checkout, page, and notification text', async () => {
    expect(
      invoiceCheckoutName({
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        title: '  Kitchen  ',
      }),
    ).toBe('Kitchen');
    expect(
      invoiceCheckoutName({
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        title: '   ',
      }),
    ).toBe('Invoice');
    expect(invoicePageTitle({ title: '  Kitchen  ' })).toBe('  Kitchen  ');
    expect(
      invoiceCheckoutName({
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        title: 'Kitchen',
        imported_invoice_id: '0042',
      }),
    ).toBe('0042');

    const db = {
      from() {
        const builder = {
          select() {
            return builder;
          },
          eq() {
            return builder;
          },
          maybeSingle() {
            return Promise.resolve({ data: { imported_quote_id: null }, error: null });
          },
        };
        return builder;
      },
    };
    await expect(
      quoteNotificationTitle(db as never, 'tenant-1', 'quote-1', '  Weekly clean  '),
    ).resolves.toBe('  Weekly clean  ');
  });
});

describe('bank match scoring', () => {
  it('does not suggest a native invoice only because an earlier payment equals the deposit', async () => {
    const upsert = vi.fn();
    const db = {
      from(table: string) {
        const builder = {
          select() {
            return builder;
          },
          eq() {
            return builder;
          },
          is() {
            return builder;
          },
          order() {
            return builder;
          },
          limit() {
            if (table === 'bank_transactions') {
              return Promise.resolve({
                data: [
                  {
                    id: 'tx-1',
                    amount_cents: -5000,
                    name: 'Zelle deposit',
                    merchant_name: null,
                    posted_date: '2026-01-15',
                  },
                ],
                error: null,
              });
            }
            return builder;
          },
          update() {
            return builder;
          },
          upsert,
        };
        if (table === 'tenant_invoices') {
          builder.eq = () => builder;
          (builder as { then?: unknown }).then = undefined;
          return {
            ...builder,
            eq() {
              return {
                eq() {
                  return Promise.resolve({
                    data: [
                      {
                        id: 'inv-1',
                        title: 'Other job',
                        amount_cents: 10000,
                        amount_paid_cents: 4950,
                        due_date: null,
                        customers: {
                          customer_identities: {
                            full_name: 'Nobody',
                            first_name: 'Nobody',
                            last_name: '',
                          },
                        },
                      },
                    ],
                    error: null,
                  });
                },
              };
            },
          };
        }
        return builder;
      },
    };
    const created = await generatePaymentMatchSuggestions(db as never, 'tenant-1');
    expect(created).toBe(0);
    expect(upsert).not.toHaveBeenCalled();

    const matchingUpsert = vi.fn().mockResolvedValue({ error: null });
    const matchingDb = {
      from(table: string) {
        const builder = {
          select() {
            return builder;
          },
          eq() {
            return builder;
          },
          is() {
            return builder;
          },
          order() {
            return builder;
          },
          limit() {
            if (table === 'bank_transactions') {
              return Promise.resolve({
                data: [
                  {
                    id: 'tx-1',
                    amount_cents: -5000,
                    name: 'Zelle deposit',
                    merchant_name: null,
                    posted_date: '2026-01-15',
                  },
                ],
                error: null,
              });
            }
            return builder;
          },
          update() {
            return builder;
          },
          upsert: matchingUpsert,
        };
        if (table === 'tenant_invoices') {
          return {
            select() {
              return {
                eq() {
                  return {
                    eq() {
                      return Promise.resolve({
                        data: [
                          {
                            id: 'inv-1',
                            title: 'Other job',
                            amount_cents: 10000,
                            amount_paid_cents: 5000,
                            due_date: null,
                            customers: {
                              customer_identities: {
                                full_name: 'Nobody',
                                first_name: 'Nobody',
                                last_name: '',
                              },
                            },
                          },
                        ],
                        error: null,
                      });
                    },
                  };
                },
              };
            },
          };
        }
        return builder;
      },
    };
    await expect(generatePaymentMatchSuggestions(matchingDb as never, 'tenant-1')).resolves.toBe(1);
    expect(matchingUpsert).toHaveBeenCalled();
  });
});

describe('import date parsing', () => {
  it('stores Oct, Sept, and August dates at noon UTC and keeps a real timestamp', () => {
    expect(parseDateValue('Oct 15, 2026')).toBe('2026-10-15T12:00:00.000Z');
    expect(parseDateValue('Sept 3, 2026')).toBe('2026-09-03T12:00:00.000Z');
    expect(parseDateValue('August 9, 2026')).toBe('2026-08-09T12:00:00.000Z');
    expect(parseDateValue('2026-01-15T09:30:00.000Z')).toBe('2026-01-15T09:30:00.000Z');
  });
});
