import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPERSEDED_QUOTE_RESPONSE_ERROR } from '@/lib/tenant/pendingQuoteRevision';

const QUOTE_ID = '11111111-1111-4111-8111-111111111111';
const CUSTOMER_ID = '22222222-2222-4222-8222-222222222222';

const harness = vi.hoisted(() => {
  const state = {
    quote: {
      id: '11111111-1111-4111-8111-111111111111',
      tenant_id: 'tenant-1',
      customer_id: '22222222-2222-4222-8222-222222222222',
      status: 'sent',
      is_locked: false,
      title: 'Weekly clean',
      amount_cents: 12000,
      currency: 'usd',
      superseded_by_quote_id: null as string | null,
    },
    statusWrites: 0,
    signatureWrites: 0,
  };

  function query(table: string) {
    const api = {
      select() {
        return api;
      },
      insert() {
        if (table === 'tenant_quote_acceptance_e_signatures') state.signatureWrites += 1;
        return Promise.resolve({ error: null });
      },
      update() {
        return api;
      },
      delete() {
        return api;
      },
      eq() {
        return api;
      },
      maybeSingle: async () => {
        if (table === 'tenant_quotes') return { data: { ...state.quote }, error: null };
        return { data: null, error: null };
      },
      then(onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
        return Promise.resolve({ data: null, error: null }).then(onFulfilled, onRejected);
      },
    };
    return api;
  }

  return {
    state,
    createMockAdmin: () => ({
      from: (table: string) => query(table),
    }),
  };
});

vi.mock('next/cache', () => ({
  revalidatePath: () => {},
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
}));

vi.mock('@/lib/auth/portalAccess', () => ({
  requirePortalAccess: async () => ({ user: { id: 'user-1', email: 'riley@example.test' } }),
}));

vi.mock('@/lib/customer/customerContext', () => ({
  getCustomerPortalContext: async () => ({ customerIds: [CUSTOMER_ID] }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => harness.createMockAdmin(),
}));

vi.mock('@/lib/portal/invalidatePortalCache', () => ({
  invalidateCustomerQuoteBadge: () => {},
}));

vi.mock('@/lib/tenant/quoteNotifications', () => ({
  sendQuoteNotificationEmail: async () => ({ ok: true }),
}));

vi.mock('@/lib/sms/quoteNotificationSms', () => ({
  sendQuoteNotificationSms: async () => ({ ok: true }),
}));

vi.mock('@/lib/integrations/emitQuoteWebhook', () => ({
  emitQuoteWebhookEvent: async () => ({ ok: true }),
}));

vi.mock('@/lib/tenant/quotePipelineStages', () => ({
  applyQuoteStatusAndStage: async () => {
    harness.state.statusWrites += 1;
    return { error: null };
  },
}));

vi.mock('@/lib/tenant/loadTenantOperationalSettings', () => ({
  loadTenantOperationalSettings: async () => ({ allowedCustomerPaymentMethods: ['card'] }),
  resolveRequiredPreferredPaymentMethod: () => 'card',
}));

vi.mock('@/lib/tenant/quoteAcceptanceFollowUp', () => ({
  applyQuoteAcceptanceFollowUp: async () => ({}),
}));

vi.mock('@/lib/promotions/quotePromotions', () => ({
  finalizeQuotePromotionsOnAccept: async () => {},
}));

import { respondToCustomerQuote } from './actions';

function form(decision: 'accept' | 'decline') {
  const data = new FormData();
  data.set('quote_id', QUOTE_ID);
  data.set('decision', decision);
  data.set('preferred_payment_method', 'card');
  data.set('signature_kind', 'typed_name');
  data.set('typed_full_name', 'Riley Example');
  return data;
}

describe('respondToCustomerQuote superseded quotes', () => {
  beforeEach(() => {
    harness.state.quote.status = 'sent';
    harness.state.quote.is_locked = false;
    harness.state.quote.superseded_by_quote_id = null;
    harness.state.statusWrites = 0;
    harness.state.signatureWrites = 0;
  });

  it('rejects accept on a superseded quote before writing a signature', async () => {
    harness.state.quote.superseded_by_quote_id = '33333333-3333-4333-8333-333333333333';
    const result = await respondToCustomerQuote({}, form('accept'));
    expect(result.error).toBe(SUPERSEDED_QUOTE_RESPONSE_ERROR);
    expect(harness.state.signatureWrites).toBe(0);
    expect(harness.state.statusWrites).toBe(0);
  });

  it('rejects decline on a superseded quote', async () => {
    harness.state.quote.superseded_by_quote_id = '33333333-3333-4333-8333-333333333333';
    const result = await respondToCustomerQuote({}, form('decline'));
    expect(result.error).toBe(SUPERSEDED_QUOTE_RESPONSE_ERROR);
    expect(harness.state.statusWrites).toBe(0);
  });
});
