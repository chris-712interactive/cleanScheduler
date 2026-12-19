import { beforeEach, describe, expect, it, vi } from 'vitest';

const QUOTE_ID = '11111111-1111-4111-8111-111111111111';
const CUSTOMER_ID = '22222222-2222-4222-8222-222222222222';

const harness = vi.hoisted(() => {
  const state = {
    role: 'owner' as 'owner' | 'viewer',
    quote: {
      id: '11111111-1111-4111-8111-111111111111',
      status: 'draft',
      is_locked: false,
      customer_id: '22222222-2222-4222-8222-222222222222',
      property_id: null as string | null,
      title: 'Weekly clean',
      version_number: 1,
      superseded_by_quote_id: null as string | null,
    },
    notifyOk: true,
    resendOk: true,
    resendError:
      'The quote could not be resent. Check the customer email and phone, then try again.',
    versionWrites: 0,
  };

  const sendEmail = vi.fn(async () => ({ ok: state.notifyOk }));
  const sendSms = vi.fn(async () => ({ ok: true }));
  const emitWebhook = vi.fn(async () => ({ ok: true }));
  const resendDelivery = vi.fn(async () =>
    state.resendOk ? ({ ok: true } as const) : ({ ok: false, error: state.resendError } as const),
  );

  function query(table: string) {
    const filters: Record<string, unknown> = {};
    let patch: Record<string, unknown> | null = null;
    const api = {
      select() {
        return api;
      },
      update(next: Record<string, unknown>) {
        patch = next;
        return api;
      },
      eq(column: string, value: unknown) {
        filters[column] = value;
        return api;
      },
      maybeSingle: async () => run(),
      then(onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
        return Promise.resolve(run()).then(onFulfilled, onRejected);
      },
    };
    return api;

    function run() {
      if (table === 'tenant_roles') {
        return { data: { id: 'role-1' }, error: null };
      }
      if (table === 'tenant_role_permissions') {
        return {
          data:
            state.role === 'owner'
              ? [{ permission_key: 'quotes.manage' }, { permission_key: 'quotes.view' }]
              : [{ permission_key: 'quotes.view' }],
          error: null,
        };
      }
      if (table === 'tenant_quote_pipeline_stages') {
        return { data: { id: 'stage-sent' }, error: null };
      }
      if (table === 'tenant_operational_settings') {
        return { data: { require_consultation_before_quote: false }, error: null };
      }
      if (table === 'tenant_quotes') {
        if (filters.id && filters.id !== state.quote.id) return { data: null, error: null };
        if (patch) {
          if (typeof patch.version_number === 'number') state.versionWrites += 1;
          if (typeof patch.status === 'string') state.quote.status = patch.status;
          return { data: state.quote, error: null };
        }
        return { data: { ...state.quote }, error: null };
      }
      return { data: null, error: null };
    }
  }

  return {
    state,
    sendEmail,
    sendSms,
    emitWebhook,
    resendDelivery,
    createMockAdmin: () => ({
      from: (table: string) => query(table),
    }),
  };
});

vi.mock('next/cache', () => ({
  revalidatePath: () => {},
}));

vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: harness.state.role,
    roleId: 'role-1',
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => harness.createMockAdmin(),
}));

vi.mock('@/lib/portal/invalidatePortalCache', () => ({
  invalidateCustomerQuoteBadge: () => {},
}));

vi.mock('@/lib/tenant/quoteNotifications', () => ({
  sendQuoteNotificationEmail: () => harness.sendEmail(),
}));

vi.mock('@/lib/sms/quoteNotificationSms', () => ({
  sendQuoteNotificationSms: () => harness.sendSms(),
}));

vi.mock('@/lib/integrations/emitQuoteWebhook', () => ({
  emitQuoteWebhookEvent: () => harness.emitWebhook(),
}));

vi.mock('@/lib/tenant/quoteResendDelivery', () => ({
  resendQuoteDelivery: () => harness.resendDelivery(),
}));

vi.mock('@/lib/tenant/quotePipelineStages', async () => {
  const actual = await vi.importActual('@/lib/tenant/quotePipelineStages');
  return {
    ...actual,
    applyQuoteStatusAndStage: async (
      _admin: unknown,
      _tenantId: string,
      _quoteId: string,
      status: string,
    ) => {
      harness.state.quote.status = status;
      return { error: null };
    },
  };
});

import { resendTenantQuote, sendDraftTenantQuote } from './actions';

describe('sendDraftTenantQuote and resendTenantQuote', () => {
  beforeEach(() => {
    harness.state.role = 'owner';
    harness.state.quote = {
      id: QUOTE_ID,
      status: 'draft',
      is_locked: false,
      customer_id: CUSTOMER_ID,
      property_id: null,
      title: 'Weekly clean',
      version_number: 1,
      superseded_by_quote_id: null,
    };
    harness.state.notifyOk = true;
    harness.state.resendOk = true;
    harness.state.versionWrites = 0;
    harness.sendEmail.mockClear();
    harness.sendSms.mockClear();
    harness.emitWebhook.mockClear();
    harness.resendDelivery.mockClear();
  });

  it('sends a draft quote and moves it to sent', async () => {
    const result = await sendDraftTenantQuote('acme', QUOTE_ID);
    expect(result).toEqual({ ok: true });
    expect(harness.state.quote.status).toBe('sent');
    expect(harness.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('keeps a send error visible when notification fails', async () => {
    harness.state.notifyOk = false;
    const result = await sendDraftTenantQuote('acme', QUOTE_ID);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/could not be notified/i);
    }
    expect(harness.state.quote.status).toBe('sent');
  });

  it('refuses to send a quote that is already sent', async () => {
    harness.state.quote.status = 'sent';
    const result = await sendDraftTenantQuote('acme', QUOTE_ID);
    expect(result).toMatchObject({ ok: false });
    expect(harness.sendEmail).not.toHaveBeenCalled();
  });

  it('refuses send and resend without quotes.manage', async () => {
    harness.state.role = 'viewer';
    const send = await sendDraftTenantQuote('acme', QUOTE_ID);
    harness.state.quote.status = 'sent';
    const resend = await resendTenantQuote('acme', QUOTE_ID);
    expect(send.ok).toBe(false);
    expect(resend.ok).toBe(false);
    expect(harness.resendDelivery).not.toHaveBeenCalled();
  });

  it('resends a pending quote without changing the version number', async () => {
    harness.state.quote.status = 'sent';
    const result = await resendTenantQuote('acme', QUOTE_ID);
    expect(result).toEqual({ ok: true });
    expect(harness.resendDelivery).toHaveBeenCalledTimes(1);
    expect(harness.state.quote.version_number).toBe(1);
    expect(harness.state.versionWrites).toBe(0);
    expect(harness.state.quote.status).toBe('sent');
  });

  it('does not resend draft, accepted, declined, expired, or superseded quotes', async () => {
    for (const status of ['draft', 'accepted', 'declined', 'expired'] as const) {
      harness.state.quote.status = status;
      harness.state.quote.is_locked = status === 'accepted';
      const result = await resendTenantQuote('acme', QUOTE_ID);
      expect(result.ok).toBe(false);
    }
    harness.state.quote.status = 'sent';
    harness.state.quote.is_locked = false;
    harness.state.quote.superseded_by_quote_id = '33333333-3333-4333-8333-333333333333';
    const superseded = await resendTenantQuote('acme', QUOTE_ID);
    expect(superseded.ok).toBe(false);
    expect(harness.resendDelivery).not.toHaveBeenCalled();
  });

  it('surfaces a resend delivery failure', async () => {
    harness.state.quote.status = 'sent';
    harness.state.resendOk = false;
    const result = await resendTenantQuote('acme', QUOTE_ID);
    expect(result).toEqual({ ok: false, error: harness.state.resendError });
  });
});
