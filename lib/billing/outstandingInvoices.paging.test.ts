import { describe, expect, it } from 'vitest';
import {
  loadPagedTenantInvoiceRows,
  OUTSTANDING_INVOICE_PAGE_SIZE,
} from '@/lib/billing/outstandingInvoices';
import { runQuotePipelineReport } from '@/lib/reports/quotePipelineReport';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('loadPagedTenantInvoiceRows', () => {
  it('returns every row past the first page', async () => {
    const rows = Array.from({ length: OUTSTANDING_INVOICE_PAGE_SIZE + 7 }, (_, index) => ({
      id: `row-${String(index).padStart(5, '0')}`,
    }));
    const loaded = await loadPagedTenantInvoiceRows(async (afterId) => {
      const page = rows
        .filter((row) => (afterId ? row.id > afterId : true))
        .slice(0, OUTSTANDING_INVOICE_PAGE_SIZE);
      return { data: page, error: null };
    });
    expect(loaded).toHaveLength(OUTSTANDING_INVOICE_PAGE_SIZE + 7);
  });

  it('throws when a page query fails', async () => {
    await expect(
      loadPagedTenantInvoiceRows(async () => ({
        data: null,
        error: { message: 'quote read failed' },
      })),
    ).rejects.toThrow('quote read failed');
  });
});

describe('quote pipeline paging', () => {
  it('counts quotes past the first 1000 rows and throws on a query error', async () => {
    const quotes = Array.from({ length: 1005 }, (_, index) => ({
      id: `quote-${String(index).padStart(5, '0')}`,
      tenant_id: 'tenant-a',
      status: 'sent',
      amount_cents: 100,
      created_at: '2026-12-01T00:00:00.000Z',
      superseded_by_quote_id: null,
    }));

    function fakeDb(fail: boolean): SupabaseClient<Database> {
      return {
        from() {
          const state = { afterId: null as string | null, limit: OUTSTANDING_INVOICE_PAGE_SIZE };
          const api = {
            select() {
              return api;
            },
            eq() {
              return api;
            },
            is() {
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
              if (fail) {
                return Promise.resolve(
                  resolve({ data: null, error: { message: 'quote read failed' } }),
                );
              }
              const page = quotes
                .filter((row) => (state.afterId ? row.id > state.afterId : true))
                .slice(0, state.limit);
              return Promise.resolve(resolve({ data: page, error: null }));
            },
          };
          return api;
        },
      } as unknown as SupabaseClient<Database>;
    }

    const report = await runQuotePipelineReport(fakeDb(false), 'tenant-a', null, null);
    expect(report.summary.find((line) => line.label === 'Quotes')?.value).toBe('1005');
    await expect(runQuotePipelineReport(fakeDb(true), 'tenant-a', null, null)).rejects.toThrow(
      'quote read failed',
    );
  });
});
