import { describe, expect, it } from 'vitest';
import { runCollectionsSummaryReport } from '@/lib/reports/collectionsSummaryReport';
import { getReportsHubMetrics } from '@/lib/reports/hubMetrics';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

type PaymentRow = {
  id: string;
  tenant_id: string;
  method: string;
  amount_cents: number;
  recorded_at: string;
  recorded_via?: string;
  received_at?: string | null;
  deposited_at?: string | null;
};

function fakeDb(options: {
  payments: PaymentRow[];
  failImportedSelect: boolean;
}): SupabaseClient<Database> {
  return {
    from(table: string) {
      const state = {
        select: '',
        afterId: null as string | null,
        limit: 1000,
        tenantId: '',
      };
      const api = {
        select(columns: string) {
          state.select = columns;
          return api;
        },
        eq(column: string, value: string) {
          if (column === 'tenant_id') state.tenantId = value;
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
        order() {
          return api;
        },
        gt(_column: string, value: string) {
          state.afterId = value;
          return api;
        },
        limit(value: number) {
          state.limit = value;
          return api;
        },
        then(resolve: (value: unknown) => unknown) {
          if (table === 'tenant_invoices') {
            return Promise.resolve(resolve({ data: [], error: null }));
          }
          if (
            options.failImportedSelect &&
            table === 'tenant_invoice_payments' &&
            state.select.includes('is_imported_payment')
          ) {
            return Promise.resolve(
              resolve({
                data: null,
                error: { code: '42703', message: 'is_imported_payment is unavailable' },
              }),
            );
          }
          const page = options.payments
            .filter((row) => row.tenant_id === state.tenantId)
            .filter((row) => (state.afterId ? row.id > state.afterId : true))
            .sort((left, right) => left.id.localeCompare(right.id))
            .slice(0, state.limit);
          return Promise.resolve(resolve({ data: page, error: null }));
        },
      };
      return api;
    },
  } as unknown as SupabaseClient<Database>;
}

const payments: PaymentRow[] = [
  {
    id: 'pay-1',
    tenant_id: 'tenant-a',
    method: 'card',
    amount_cents: 2500,
    recorded_at: '2026-12-30T00:00:00.000Z',
    recorded_via: 'stripe_checkout',
  },
];

describe('legacy payment schema fallback', () => {
  it('falls back on collections when the missing column error keeps its Postgres code', async () => {
    const report = await runCollectionsSummaryReport(
      fakeDb({ payments, failImportedSelect: true }),
      'tenant-a',
      null,
      null,
    );
    expect(report.summary.find((line) => line.label === 'Net collected')?.value).toBe('$25.00');
  });

  it('falls back on the reports hub when the missing column error keeps its Postgres code', async () => {
    const hub = await getReportsHubMetrics(
      fakeDb({ payments, failImportedSelect: true }),
      'tenant-a',
    );
    expect(hub.collected7d).toBe('$25.00');
  });
});
