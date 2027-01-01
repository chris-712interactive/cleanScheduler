import { describe, expect, it } from 'vitest';
import { REPORT_ID_CHUNK_SIZE } from '@/lib/billing/outstandingInvoices';
import { runRevenueByServiceReport } from '@/lib/reports/revenueByServiceReport';
import { runSalesTaxSummaryReport } from '@/lib/reports/salesTaxSummaryReport';
import { loadQualityProfitReport } from '@/lib/reports/loadQualityProfitReport';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown> & { id?: string; user_id?: string };

function fakeDb(tables: Record<string, Row[]>): {
  db: SupabaseClient<Database>;
  inCalls: Array<{ table: string; size: number }>;
} {
  const inCalls: Array<{ table: string; size: number }> = [];
  const db = {
    from(table: string) {
      const state = {
        ids: null as string[] | null,
        idColumn: 'id',
        afterId: null as string | null,
        limit: 1000,
        rangeFrom: 0,
        rangeTo: 999,
        tenantId: '',
      };
      const api = {
        select() {
          return api;
        },
        eq(column: string, value: string) {
          if (column === 'tenant_id') state.tenantId = value;
          return api;
        },
        is() {
          return api;
        },
        neq() {
          return api;
        },
        gte() {
          return api;
        },
        lte() {
          return api;
        },
        in(column: string, values: string[]) {
          state.ids = values;
          state.idColumn = column;
          inCalls.push({ table, size: values.length });
          return api;
        },
        order() {
          return api;
        },
        gt(column: string, value: string) {
          state.afterId = value;
          state.idColumn = column;
          return api;
        },
        limit(value: number) {
          state.limit = value;
          return api;
        },
        range(from: number, to: number) {
          state.rangeFrom = from;
          state.rangeTo = to;
          return api;
        },
        maybeSingle: async () => ({ data: { client_rating_low_score_threshold: 3 }, error: null }),
        then(resolve: (value: unknown) => unknown) {
          const rows = (tables[table] ?? [])
            .filter((row) => !state.tenantId || row.tenant_id === state.tenantId || !row.tenant_id)
            .filter((row) => {
              if (!state.ids) return true;
              const key = String(row[state.idColumn] ?? row.id ?? '');
              return state.ids.includes(key);
            })
            .filter((row) => {
              if (!state.afterId) return true;
              const key = String(row.id ?? row.user_id ?? '');
              return key > state.afterId;
            })
            .sort((left, right) => {
              const leftKey = `${String(left.id ?? left.visit_id ?? '')}:${String(left.user_id ?? '')}`;
              const rightKey = `${String(right.id ?? right.visit_id ?? '')}:${String(right.user_id ?? '')}`;
              return leftKey.localeCompare(rightKey);
            });
          const page = rows.slice(
            state.rangeFrom,
            Math.min(state.rangeTo + 1, state.rangeFrom + state.limit),
          );
          return Promise.resolve(resolve({ data: page, error: null }));
        },
      };
      return api;
    },
  } as unknown as SupabaseClient<Database>;
  return { db, inCalls };
}

describe('report query scope', () => {
  it('keeps revenue and tax totals while loading only the accepted quote lines', async () => {
    const quotes = [
      {
        id: 'quote-1',
        tenant_id: 'tenant-a',
        status: 'accepted',
        accepted_at: '2026-12-02T00:00:00.000Z',
        superseded_by_quote_id: null,
        tax_mode: 'exclusive',
        tax_rate_bps: 1000,
        quote_discount_kind: 'none',
        quote_discount_value: 0,
        amount_cents: 10000,
        property_id: 'prop-1',
        tenant_customer_properties: { state: 'TX', postal_code: '78701' },
      },
    ];
    const lines = [
      {
        id: 'line-1',
        tenant_id: 'tenant-a',
        quote_id: 'quote-1',
        service_label: 'Standard clean',
        amount_cents: 10000,
        line_discount_kind: 'none',
        line_discount_value: 0,
      },
      {
        id: 'line-2',
        tenant_id: 'tenant-a',
        quote_id: 'quote-other',
        service_label: 'Other',
        amount_cents: 50000,
        line_discount_kind: 'none',
        line_discount_value: 0,
      },
    ];
    const { db, inCalls } = fakeDb({
      tenant_quotes: quotes,
      tenant_quote_line_items: lines,
    });

    const revenue = await runRevenueByServiceReport(db, 'tenant-a', null, null);
    expect(revenue.summary.find((line) => line.label === 'Accepted value')?.value).toBe('$100.00');
    expect(revenue.rows).toEqual([
      { serviceLabel: 'Standard clean', lineCount: 1, totalCents: 10000 },
    ]);

    const tax = await runSalesTaxSummaryReport(db, 'tenant-a', null, null);
    expect(tax.summary.find((line) => line.label === 'Tax collected (est.)')?.value).toBe('$10.00');
    expect(
      inCalls.some((call) => call.table === 'tenant_quote_line_items' && call.size === 1),
    ).toBe(true);
  });

  it('chunks quality lookups past 200 ids and keeps the payment total', async () => {
    const payments = Array.from({ length: 205 }, (_, index) => ({
      id: `pay-${String(index).padStart(4, '0')}`,
      tenant_id: 'tenant-a',
      invoice_id: `inv-${String(index).padStart(4, '0')}`,
      amount_cents: 100,
      stripe_charge_id: `ch_${index}`,
      recorded_at: '2026-06-01T00:00:00.000Z',
    }));
    const invoices = payments.map((payment, index) => ({
      id: payment.invoice_id,
      tenant_id: 'tenant-a',
      customer_id: `cust-${String(index).padStart(4, '0')}`,
      visit_id: `visit-${String(index).padStart(4, '0')}`,
    }));
    const visits = invoices.map((invoice) => ({ id: invoice.visit_id, tenant_id: 'tenant-a' }));
    const assignees = invoices.map((invoice, index) => ({
      visit_id: invoice.visit_id,
      user_id: `user-${String(index).padStart(4, '0')}`,
    }));
    const customers = invoices.map((invoice) => ({
      id: invoice.customer_id,
      tenant_id: 'tenant-a',
      customer_identities: { first_name: 'Pat', last_name: 'Lee', full_name: 'Pat Lee' },
    }));
    const profiles = assignees.map((row) => ({
      user_id: row.user_id,
      display_name: 'Cleaner',
    }));
    const { db, inCalls } = fakeDb({
      tenant_quotes: [],
      tenant_invoice_payments: payments,
      tenant_stripe_refunds: [],
      tenant_visit_quality_events: [],
      tenant_invoices: invoices,
      tenant_visit_ratings: [],
      tenant_scheduled_visits: visits,
      tenant_scheduled_visit_assignees: assignees,
      customers,
      user_profiles: profiles,
    });

    const loaded = await loadQualityProfitReport(
      db,
      'tenant-a',
      '2026-05-17T00:00:00.000Z',
      '2026-06-15T23:59:59.999Z',
    );
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.report.revenueCents).toBe(20500);
    const invoiceChunks = inCalls.filter((call) => call.table === 'tenant_invoices');
    expect(invoiceChunks.length).toBeGreaterThan(1);
    expect(invoiceChunks.every((call) => call.size <= REPORT_ID_CHUNK_SIZE)).toBe(true);
    expect(invoiceChunks.reduce((sum, call) => sum + call.size, 0)).toBe(205);
  });

  it('keeps quality totals when assignee rows span more than one page', async () => {
    const visitCount = 201;
    const crewSize = 6;
    const payments = Array.from({ length: visitCount }, (_, index) => ({
      id: `pay-${String(index).padStart(4, '0')}`,
      tenant_id: 'tenant-a',
      invoice_id: `inv-${String(index).padStart(4, '0')}`,
      amount_cents: 600,
      stripe_charge_id: `ch_${index}`,
      recorded_at: '2026-06-01T00:00:00.000Z',
    }));
    const invoices = payments.map((payment, index) => ({
      id: payment.invoice_id,
      tenant_id: 'tenant-a',
      customer_id: `cust-${String(index).padStart(4, '0')}`,
      visit_id: `visit-${String(index).padStart(4, '0')}`,
    }));
    const visits = invoices.map((invoice) => ({ id: invoice.visit_id, tenant_id: 'tenant-a' }));
    const assignees = invoices.flatMap((invoice) =>
      Array.from({ length: crewSize }, (_, crewIndex) => ({
        visit_id: invoice.visit_id,
        user_id: `user-${String(crewIndex).padStart(2, '0')}`,
      })),
    );
    expect(assignees.length).toBeGreaterThan(1000);
    const customers = invoices.map((invoice) => ({
      id: invoice.customer_id,
      tenant_id: 'tenant-a',
      customer_identities: { first_name: 'Pat', last_name: 'Lee', full_name: 'Pat Lee' },
    }));
    const profiles = Array.from({ length: crewSize }, (_, crewIndex) => ({
      user_id: `user-${String(crewIndex).padStart(2, '0')}`,
      display_name: `Cleaner ${crewIndex}`,
    }));
    const { db } = fakeDb({
      tenant_quotes: [],
      tenant_invoice_payments: payments,
      tenant_stripe_refunds: [],
      tenant_visit_quality_events: [],
      tenant_invoices: invoices,
      tenant_visit_ratings: [],
      tenant_scheduled_visits: visits,
      tenant_scheduled_visit_assignees: assignees,
      customers,
      user_profiles: profiles,
    });

    const loaded = await loadQualityProfitReport(
      db,
      'tenant-a',
      '2026-05-17T00:00:00.000Z',
      '2026-06-15T23:59:59.999Z',
    );
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.report.revenueCents).toBe(visitCount * 600);
    expect(loaded.report.cleaners).toHaveLength(crewSize);
    expect(loaded.report.cleaners.reduce((sum, row) => sum + row.revenueCents, 0)).toBe(
      visitCount * 600,
    );
    expect(loaded.report.cleaners.every((row) => row.revenueCents === visitCount * 100)).toBe(true);
  });
});
