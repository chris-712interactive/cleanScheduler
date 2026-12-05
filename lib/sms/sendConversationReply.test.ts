import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn();

vi.mock('@/lib/sms/sentDmServer', () => ({
  isSentDmConfigured: () => true,
  shouldUseSentDmSandbox: () => true,
  getSentDmClient: () => ({ messages: { send } }),
}));

import { sendConversationReply } from '@/lib/sms/sendConversationReply';

const TENANT = '33333333-3333-4333-8333-333333333333';

function admin(options?: { optedOut?: boolean; reserveFails?: boolean }) {
  const releases: boolean[] = [];
  return {
    releases,
    from(table: string) {
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      chain.select = self;
      chain.eq = self;
      chain.gte = self;
      chain.insert = async () => ({ data: null, error: null });
      chain.maybeSingle = async () => {
        if (table === 'tenant_sms_opt_outs') {
          return { data: options?.optedOut ? { opted_out: true } : null, error: null };
        }
        if (table === 'tenant_operational_settings') {
          return { data: { sms_inbound_e164: '+15555550100' }, error: null };
        }
        if (table === 'tenant_billing_accounts') {
          return {
            data: {
              status: 'active',
              platform_plan: options?.reserveFails ? 'starter' : 'pro',
              stripe_subscription_status: null,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      };
      chain.then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve);
      return chain;
    },
    rpc: async (name: string, args: { p_refund_pack?: boolean }) => {
      if (name === 'reserve_sms_segments') {
        return {
          data: { ok: true, from_pack: 0, reservation_id: 'res-reply' },
          error: null,
        };
      }
      if (name === 'release_sms_reservation') {
        releases.push(Boolean(args.p_refund_pack));
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
  };
}

describe('sendConversationReply', () => {
  beforeEach(() => {
    send.mockReset();
    delete process.env.OUTBOUND_SUPPRESSED;
  });

  it('does not call Sent when outbound is suppressed', async () => {
    process.env.OUTBOUND_SUPPRESSED = '1';
    const result = await sendConversationReply({
      admin: admin() as never,
      tenantId: TENANT,
      toPhone: '+15555550123',
      body: 'On our way.',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.suppressed).toBe(true);
    expect(send).not.toHaveBeenCalled();
    delete process.env.OUTBOUND_SUPPRESSED;
  });

  it('does not send to an opted-out number', async () => {
    const result = await sendConversationReply({
      admin: admin({ optedOut: true }) as never,
      tenantId: TENANT,
      toPhone: '+15555550123',
      body: 'On our way.',
    });
    expect(result.ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends free-form text from the workspace number and logs the reply', async () => {
    send.mockResolvedValue({
      success: true,
      data: { recipients: [{ message_id: 'reply-1', channel: 'sms', body: 'On our way.' }] },
    });
    const client = admin();
    const result = await sendConversationReply({
      admin: client as never,
      tenantId: TENANT,
      toPhone: '5555550123',
      body: 'On our way.',
      channel: 'sms',
    });
    expect(result).toEqual({ ok: true, segmentCount: 1 });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'On our way.',
        to: ['+15555550123'],
        channel: ['sms'],
        channels: { sms: [{ from: ['+15555550100'] }] },
      }),
    );
    expect(client.releases).toEqual([false]);
  });

  it('does not call Sent when the plan cannot text', async () => {
    const result = await sendConversationReply({
      admin: admin({ reserveFails: true }) as never,
      tenantId: TENANT,
      toPhone: '+15555550123',
      body: 'On our way.',
    });
    expect(result.ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});
