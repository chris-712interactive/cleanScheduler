import { describe, expect, it } from 'vitest';
import {
  getTenantOutstandingInvoicesSummary,
  OUTSTANDING_INVOICE_PAGE_SIZE,
} from '@/lib/billing/outstandingInvoices';
import { getReportsHubMetrics } from '@/lib/reports/hubMetrics';
import { runOutstandingBalancesReport } from '@/lib/reports/outstandingBalancesReport';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

type InvoiceRow = {
  id: string;
  tenant_id: string;
  title: string;
  status: string;
  amount_cents: number;
  amount_paid_cents: number;
  due_date: string | null;
  customer_id: string;
  customers: {
    customer_identities: {
      first_name: string | null;
      last_name: string | null;
      full_name: string | null;
    };
  };
};

function invoice(
  index: number,
  tenantId: string,
  remainingCents: number,
  dueDate: string | null,
): InvoiceRow {
  return {
    id: `inv-${String(index).padStart(5, '0')}`,
    tenant_id: tenantId,
    title: `Invoice ${index}`,
    status: 'open',
    amount_cents: remainingCents,
    amount_paid_cents: 0,
    due_date: dueDate,
    customer_id: `cust-${tenantId}`,
    customers: {
      customer_identities: { first_name: 'Pat', last_name: 'Lee', full_name: 'Pat Lee' },
    },
  };
}

function fakeDb(
  rows: InvoiceRow[],
  options?: { failOnPage?: number; payments?: unknown[] },
): SupabaseClient<Database> {
  let invoicePages = 0;
  return {
    from(table: string) {
      const state = {
        tenantId: '',
        afterId: null as string | null,
        limit: OUTSTANDING_INVOICE_PAGE_SIZE,
        neqVoid: false,
      };
      const api = {
        select() {
          return api;
        },
        eq(column: string, value: string) {
          if (column === 'tenant_id') state.tenantId = value;
          return api;
        },
        neq(column: string, value: string) {
          if (column === 'status' && value === 'void') state.neqVoid = true;
          return api;
        },
        gte() {
          return api;
        },
        order() {
          return api;
        },
        gt(column: string, value: string) {
          if (column === 'id') state.afterId = value;
          return api;
        },
        limit(value: number) {
          state.limit = value;
          return api;
        },
        then(resolve: (value: unknown) => unknown) {
          if (table === 'tenant_invoice_payments') {
            const payments = (options?.payments ?? []) as Array<{ id?: string }>;
            const page = payments
              .filter((row) => (state.afterId && row.id ? row.id > state.afterId : true))
              .slice(0, state.limit);
            return Promise.resolve(resolve({ data: page, error: null }));
          }
          invoicePages += 1;
          if (options?.failOnPage === invoicePages) {
            return Promise.resolve(
              resolve({ data: null, error: { message: 'invoice read failed' } }),
            );
          }
          const matched = rows
            .filter((row) => row.tenant_id === state.tenantId)
            .filter((row) => (state.neqVoid ? row.status !== 'void' : true))
            .filter((row) => (state.afterId ? row.id > state.afterId : true))
            .sort((left, right) => left.id.localeCompare(right.id));
          const page = matched.slice(0, state.limit);
          return Promise.resolve(resolve({ data: page, error: null }));
        },
      };
      return api;
    },
  } as unknown as SupabaseClient<Database>;
}

describe('outstanding invoice paging', () => {
  it('counts every open invoice past the first 1000 rows for the hub and the report', async () => {
    const asOf = '2026-12-30T00:00:00.000Z';
    const dueCurrent = '2026-12-20T00:00:00.000Z';
    const due3160 = '2026-11-15T00:00:00.000Z';
    const due6190 = '2026-10-15T00:00:00.000Z';
    const due90 = '2026-08-01T00:00:00.000Z';
    const rows: InvoiceRow[] = [];
    for (let index = 0; index < 2507; index += 1) {
      const due =
        index < 1000 ? dueCurrent : index < 1800 ? due3160 : index < 2200 ? due6190 : due90;
      rows.push(invoice(index, 'tenant-a', 1000, due));
    }
    rows.push(invoice(9000, 'tenant-b', 50_000, dueCurrent));
    rows.push({
      ...invoice(9001, 'tenant-a', 0, dueCurrent),
      amount_cents: 500,
      amount_paid_cents: 500,
    });
    rows.push({ ...invoice(9002, 'tenant-a', 2500, dueCurrent), status: 'void' });

    const db = fakeDb(rows);
    const summary = await getTenantOutstandingInvoicesSummary(db, 'tenant-a');
    expect(summary.invoiceCount).toBe(2507);
    expect(summary.totalCents).toBe(2_507_000);
    expect(summary.pastDueCount).toBe(2507);

    const hub = await getReportsHubMetrics(db, 'tenant-a');
    expect(hub.outstandingTotal).toBe('$25,070.00');
    expect(hub.outstandingBadge).toBe('2507 overdue');

    const report = await runOutstandingBalancesReport(db, 'tenant-a', asOf);
    expect(report.rows).toHaveLength(2507);
    expect(report.summary.find((line) => line.label === 'Total outstanding')?.value).toBe(
      '$25,070.00',
    );
    expect(report.summary.find((line) => line.label === 'Open invoices')?.value).toBe('2507');
    expect(report.bucketTotals.current).toBe(1_000_000);
    expect(report.bucketTotals.days_31_60).toBe(800_000);
    expect(report.bucketTotals.days_61_90).toBe(400_000);
    expect(report.bucketTotals.days_90_plus).toBe(307_000);
  });

  it('keeps smaller workspaces unchanged and surfaces query errors', async () => {
    const rows = [
      invoice(1, 'tenant-a', 1500, '2026-12-01T00:00:00.000Z'),
      invoice(2, 'tenant-a', 2500, null),
    ];
    const db = fakeDb(rows);
    const summary = await getTenantOutstandingInvoicesSummary(db, 'tenant-a');
    expect(summary).toEqual({ totalCents: 4000, invoiceCount: 2, pastDueCount: 1 });

    const report = await runOutstandingBalancesReport(db, 'tenant-a', '2026-12-30T00:00:00.000Z');
    expect(report.rows).toHaveLength(2);
    expect(report.bucketTotals.no_due_date).toBe(2500);

    await expect(
      getTenantOutstandingInvoicesSummary(fakeDb(rows, { failOnPage: 1 }), 'tenant-a'),
    ).rejects.toThrow('invoice read failed');
    await expect(
      runOutstandingBalancesReport(fakeDb(rows, { failOnPage: 1 }), 'tenant-a', null),
    ).rejects.toThrow('invoice read failed');
  });
});
