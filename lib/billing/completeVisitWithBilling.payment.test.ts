import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  payments: [] as Array<{ id: string; notes: string | null }>,
  paymentLookupError: null as { message: string } | null,
  insertedPayment: null as Record<string, unknown> | null,
  invoice: {
    id: 'inv-1',
    status: 'open',
    amount_cents: 20000,
    amount_paid_cents: 5000,
    visit_id: 'visit-1',
  },
}));

vi.mock('@/lib/billing/applySubscriptionCoverage', () => ({
  claimVisitCoverage: async () => ({ kind: 'bill', amountCents: 20000 }),
}));
vi.mock('@/lib/audit/recordTenantPaymentEvent', () => ({
  recordTenantPaymentEvent: async () => {},
}));
vi.mock('@/lib/integrations/emitInvoiceWebhook', () => ({
  afterInvoicePaymentRecorded: async () => {},
}));

import { applyVisitCompletionBilling } from './completeVisitWithBilling';

function adminClient() {
  return {
    from(table: string) {
      const chain = {
        select() {
          return chain;
        },
        insert(row: Record<string, unknown>) {
          if (table === 'tenant_invoice_payments') harness.insertedPayment = row;
          return chain;
        },
        eq() {
          return chain;
        },
        neq() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        maybeSingle: async () => {
          if (table === 'tenant_invoices') return { data: harness.invoice, error: null };
          return { data: null, error: null };
        },
        single: async () => {
          if (table === 'tenant_invoice_payments') {
            return { data: { id: 'pay-2' }, error: null };
          }
          return { data: null, error: { message: 'missing' } };
        },
        then(
          resolve: (value: { data: unknown; error: unknown }) => unknown,
          reject?: (reason: unknown) => unknown,
        ) {
          if (table === 'tenant_invoice_payments') {
            return Promise.resolve({
              data: harness.paymentLookupError ? null : harness.payments,
              error: harness.paymentLookupError,
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        },
      };
      return chain;
    },
  };
}

describe('applyVisitCompletionBilling prepay', () => {
  beforeEach(() => {
    harness.payments = [{ id: 'pay-1', notes: 'Paid when the quote was accepted' }];
    harness.paymentLookupError = null;
    harness.insertedPayment = null;
    harness.invoice = {
      id: 'inv-1',
      status: 'open',
      amount_cents: 20000,
      amount_paid_cents: 5000,
      visit_id: 'visit-1',
    };
  });

  it('records the remaining balance after a partial prepayment', async () => {
    const result = await applyVisitCompletionBilling(adminClient() as never, {
      tenantId: 'tenant-a',
      tenantSlug: 'acme',
      visitId: 'visit-1',
      customerId: 'cust-a',
      quoteId: 'quote-1',
      expectedAmountCents: 20000,
      visitTitle: 'Standard clean',
      actorRole: 'owner',
      billing: {
        paymentCollected: true,
        collectedMethod: 'cash',
        amountDollars: '200.00',
      },
    });
    expect('error' in result).toBe(false);
    expect(harness.insertedPayment).toMatchObject({
      invoice_id: 'inv-1',
      amount_cents: 15000,
      notes: 'Collected at job completion',
    });
  });

  it('fails when the payment lookup errors', async () => {
    harness.paymentLookupError = { message: 'lookup failed' };
    const result = await applyVisitCompletionBilling(adminClient() as never, {
      tenantId: 'tenant-a',
      tenantSlug: 'acme',
      visitId: 'visit-1',
      customerId: 'cust-a',
      quoteId: 'quote-1',
      expectedAmountCents: 20000,
      visitTitle: 'Standard clean',
      actorRole: 'owner',
      billing: {
        paymentCollected: true,
        collectedMethod: 'cash',
        amountDollars: '150.00',
      },
    });
    expect(result).toEqual({
      error: 'Could not check payments already recorded for this job.',
    });
    expect(harness.insertedPayment).toBeNull();
  });
});
