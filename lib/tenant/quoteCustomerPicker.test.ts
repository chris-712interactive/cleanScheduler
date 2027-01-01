import { describe, expect, it } from 'vitest';
import {
  customerQualifiesForQuotePicker,
  loadQuotePickerEligibleCustomerIds,
} from '@/lib/tenant/quoteCustomerPicker';

describe('customerQualifiesForQuotePicker', () => {
  it('includes imported customers', () => {
    expect(
      customerQualifiesForQuotePicker({
        importedAt: '2026-10-01T00:00:00.000Z',
        consultationFormCompleted: false,
      }),
    ).toBe(true);
  });

  it('includes customers who completed a consultation form', () => {
    expect(
      customerQualifiesForQuotePicker({
        importedAt: null,
        consultationFormCompleted: true,
      }),
    ).toBe(true);
  });

  it('includes a newly added customer so a draft quote can be saved', () => {
    expect(
      customerQualifiesForQuotePicker({
        importedAt: null,
        consultationFormCompleted: false,
      }),
    ).toBe(true);
  });
});

function pageClient(pages: Record<string, Array<Array<Record<string, string>>>>) {
  return {
    from(table: string) {
      const state = { after: null as string | null };
      const builder = {
        select() {
          return builder;
        },
        eq() {
          return builder;
        },
        neq() {
          return builder;
        },
        not() {
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        gt(_column: string, value: string) {
          state.after = value;
          return builder;
        },
        then(resolve: (value: { data: unknown; error: null }) => unknown) {
          const tablePages = pages[table] ?? [[]];
          const index = state.after ? 1 : 0;
          return Promise.resolve(resolve({ data: tablePages[index] ?? [], error: null }));
        },
      };
      return builder;
    },
  };
}

describe('loadQuotePickerEligibleCustomerIds', () => {
  it('keyset-pages imported customers and consultation visits', async () => {
    const firstCustomers = Array.from({ length: 1000 }, (_, index) => ({
      id: `c-${String(index).padStart(4, '0')}`,
    }));
    const client = pageClient({
      customers: [firstCustomers, [{ id: 'c-1000' }]],
      tenant_scheduled_visits: [[{ id: 'v-1', customer_id: 'late-customer' }], []],
    });
    const result = await loadQuotePickerEligibleCustomerIds(client as never, 'tenant-1');
    expect(result.error).toBeNull();
    expect(result.ids.has('c-1000')).toBe(true);
    expect(result.ids.has('late-customer')).toBe(true);
  });

  it('surfaces lookup errors', async () => {
    const client = {
      from() {
        const builder = {
          select() {
            return builder;
          },
          eq() {
            return builder;
          },
          neq() {
            return builder;
          },
          not() {
            return builder;
          },
          order() {
            return builder;
          },
          limit() {
            return builder;
          },
          gt() {
            return builder;
          },
          then(resolve: (value: { data: null; error: { message: string } }) => unknown) {
            return Promise.resolve(resolve({ data: null, error: { message: 'lookup failed' } }));
          },
        };
        return builder;
      },
    };
    const result = await loadQuotePickerEligibleCustomerIds(client as never, 'tenant-1');
    expect(result.error).toBe('lookup failed');
    expect(result.ids.size).toBe(0);
  });
});
