import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => {
  const state = {
    emailOk: true,
    liveLease: false,
    inserted: 0,
    claims: 0,
  };
  const sendEmail = vi.fn(async () => ({ ok: state.emailOk }));
  const sendSms = vi.fn(async () => ({ ok: true }));
  const emitWebhook = vi.fn(async () => ({ ok: true }));

  function query(table: string) {
    const api = {
      select() {
        return api;
      },
      insert() {
        state.inserted += 1;
        return Promise.resolve({ error: null });
      },
      update() {
        return api;
      },
      eq() {
        return api;
      },
      in() {
        return api;
      },
      maybeSingle: async () => ({ data: { channel: 'email' }, error: null }),
      then(onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
        return Promise.resolve(run()).then(onFulfilled, onRejected);
      },
    };
    return api;

    function run() {
      if (table === 'tenant_quote_create_requests') {
        return { data: [{ idempotency_key: '44444444-4444-4444-8444-444444444444' }], error: null };
      }
      if (table === 'tenant_quote_channel_sends') {
        return {
          data: state.liveLease
            ? [
                {
                  state: 'sending',
                  lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
                  idempotency_key: '44444444-4444-4444-8444-444444444444',
                  channel: 'email',
                },
              ]
            : [],
          error: null,
        };
      }
      return { data: null, error: null };
    }
  }

  return {
    state,
    sendEmail,
    sendSms,
    emitWebhook,
    admin: {
      from: (table: string) => query(table),
      rpc: async () => {
        state.claims += 1;
        return {
          data: {
            claimed: true,
            provider_key: 'quote-email-resend',
            state: 'sending',
            lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
          },
          error: null,
        };
      },
    },
  };
});

vi.mock('@/lib/tenant/quoteNotifications', () => ({
  sendQuoteNotificationEmail: () => harness.sendEmail(),
}));
vi.mock('@/lib/sms/quoteNotificationSms', () => ({
  sendQuoteNotificationSms: () => harness.sendSms(),
}));
vi.mock('@/lib/integrations/emitQuoteWebhook', () => ({
  emitQuoteWebhookEvent: () => harness.emitWebhook(),
}));

import {
  QUOTE_RESEND_FAILED_MESSAGE,
  QUOTE_RESEND_IN_FLIGHT_MESSAGE,
  resendQuoteDelivery,
} from '@/lib/tenant/quoteResendDelivery';
import { resetQuoteChannelSendLeases } from '@/lib/tenant/quoteCreateIdempotency';

describe('resendQuoteDelivery', () => {
  beforeEach(() => {
    harness.state.emailOk = true;
    harness.state.liveLease = false;
    harness.state.inserted = 0;
    harness.state.claims = 0;
    harness.sendEmail.mockClear();
    resetQuoteChannelSendLeases();
  });

  it('claims a send lease and delivers email, SMS, and webhook', async () => {
    const result = await resendQuoteDelivery(harness.admin as never, {
      tenantId: 'tenant-1',
      quoteId: '11111111-1111-4111-8111-111111111111',
      quoteTitle: 'Weekly clean',
      customerId: '22222222-2222-4222-8222-222222222222',
    });
    expect(result).toEqual({ ok: true });
    expect(harness.state.inserted).toBe(1);
    expect(harness.state.claims).toBe(3);
    expect(harness.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('does not send while a channel lease is still live', async () => {
    harness.state.liveLease = true;
    const result = await resendQuoteDelivery(harness.admin as never, {
      tenantId: 'tenant-1',
      quoteId: '11111111-1111-4111-8111-111111111111',
      quoteTitle: 'Weekly clean',
      customerId: '22222222-2222-4222-8222-222222222222',
    });
    expect(result).toEqual({ ok: false, error: QUOTE_RESEND_IN_FLIGHT_MESSAGE });
    expect(harness.sendEmail).not.toHaveBeenCalled();
  });

  it('reports a provider failure', async () => {
    harness.state.emailOk = false;
    const result = await resendQuoteDelivery(harness.admin as never, {
      tenantId: 'tenant-1',
      quoteId: '11111111-1111-4111-8111-111111111111',
      quoteTitle: 'Weekly clean',
      customerId: '22222222-2222-4222-8222-222222222222',
    });
    expect(result).toEqual({ ok: false, error: QUOTE_RESEND_FAILED_MESSAGE });
  });
});
