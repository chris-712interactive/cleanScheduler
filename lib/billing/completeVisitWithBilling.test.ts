import { describe, expect, it } from 'vitest';
import {
  createVisitInvoice,
  quoteInvoiceReusableForVisit,
} from '@/lib/billing/completeVisitWithBilling';

type InvoiceRow = {
  id: string;
  tenant_id: string;
  visit_id: string | null;
  quote_id: string | null;
  status: string;
  amount_cents: number;
  amount_paid_cents: number;
  created_at: string;
};

function invoiceClient(rows: InvoiceRow[]) {
  const inserted: Array<Record<string, unknown>> = [];
  return {
    inserted,
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let mode: 'select' | 'insert' = 'select';
      let insertRow: Record<string, unknown> | null = null;
      const builder = {
        select() {
          return builder;
        },
        insert(row: Record<string, unknown>) {
          mode = 'insert';
          insertRow = row;
          return builder;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        neq(column: string, value: unknown) {
          filters[`neq:${column}`] = value;
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        maybeSingle: async () => {
          if (table === 'tenant_scheduled_visits') {
            return { data: { property_id: null, quote_id: 'quote-1' }, error: null };
          }
          if (table === 'tenant_quotes') {
            return { data: { property_id: null }, error: null };
          }
          if (table !== 'tenant_invoices') return { data: null, error: null };
          const match = rows.find((row) => {
            if (filters.tenant_id && row.tenant_id !== filters.tenant_id) return false;
            if (filters.visit_id && row.visit_id !== filters.visit_id) return false;
            if (filters.quote_id && row.quote_id !== filters.quote_id) return false;
            if (filters['neq:status'] && row.status === filters['neq:status']) return false;
            return true;
          });
          return { data: match ?? null, error: null };
        },
        single: async () => {
          if (mode !== 'insert' || !insertRow)
            return { data: null, error: { message: 'no insert' } };
          const quoteId = (insertRow.quote_id as string | null) ?? null;
          if (quoteId && rows.some((row) => row.quote_id === quoteId && row.status !== 'void')) {
            return {
              data: null,
              error: {
                code: '23505',
                message:
                  'duplicate key value violates unique constraint "tenant_invoices_tenant_quote_uidx"',
              },
            };
          }
          const created = {
            id: `inv-${rows.length + 1}`,
            tenant_id: String(insertRow.tenant_id),
            visit_id: (insertRow.visit_id as string | null) ?? null,
            quote_id: quoteId,
            status: 'open',
            amount_cents: Number(insertRow.amount_cents),
            amount_paid_cents: 0,
            created_at: '2027-01-02T00:00:00.000Z',
          };
          rows.push(created);
          inserted.push(insertRow);
          return { data: { id: created.id }, error: null };
        },
      };
      return builder;
    },
  };
}

describe('quoteInvoiceReusableForVisit', () => {
  it('reuses a quote invoice only when it is unattached or belongs to this visit', () => {
    expect(quoteInvoiceReusableForVisit(null, 'visit-2')).toBe(true);
    expect(quoteInvoiceReusableForVisit('visit-2', 'visit-2')).toBe(true);
    expect(quoteInvoiceReusableForVisit('visit-1', 'visit-2')).toBe(false);
  });
});

describe('createVisitInvoice recurring quote', () => {
  it('does not reuse a paid invoice from an earlier visit of the same quote', async () => {
    const rows: InvoiceRow[] = [
      {
        id: 'inv-1',
        tenant_id: 'tenant-1',
        visit_id: 'visit-1',
        quote_id: 'quote-1',
        status: 'paid',
        amount_cents: 15000,
        amount_paid_cents: 15000,
        created_at: '2027-01-01T00:00:00.000Z',
      },
    ];
    const client = invoiceClient(rows);
    const result = await createVisitInvoice(client as never, {
      tenantId: 'tenant-1',
      customerId: 'customer-1',
      visitId: 'visit-2',
      quoteId: 'quote-1',
      title: 'Weekly clean',
      amountCents: 15000,
    });
    expect(result).toEqual({ invoiceId: 'inv-2', reused: false });
    expect(client.inserted[0]?.visit_id).toBe('visit-2');
    expect(client.inserted[0]?.quote_id).toBeNull();
    expect(rows[0]?.status).toBe('paid');
    expect(rows[0]?.amount_paid_cents).toBe(15000);
  });
});
