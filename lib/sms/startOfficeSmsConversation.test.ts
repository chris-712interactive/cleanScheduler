import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  customer: {
    data: {
      id: 'cust-a',
      customer_identities: { phone: '+15555550123' },
      tenant_customer_profiles: { sms_transactional_opt_in: true },
    },
    error: null,
  } as {
    data: {
      id: string;
      customer_identities: { phone: string | null };
      tenant_customer_profiles: { sms_transactional_opt_in: boolean };
    } | null;
    error: null;
  },
  smsAllowed: true,
  inbound: '+15555550100' as string | null,
  optedOut: false,
  send: vi.fn(),
}));

vi.mock('@/lib/billing/smsCredits', () => ({
  resolveTenantSmsCommunicationAllowed: async () => harness.smsAllowed,
}));
vi.mock('@/lib/sms/smsOptOut', () => ({
  smsNumberIsOptedOut: async () => harness.optedOut,
}));
vi.mock('@/lib/sms/sendConversationReply', () => ({
  sendConversationReply: (input: unknown) => harness.send(input),
}));

import { startOfficeSmsConversation } from './startOfficeSmsConversation';

function adminClient() {
  return {
    from(table: string) {
      const chain = {
        select() {
          return chain;
        },
        insert() {
          return chain;
        },
        update() {
          return chain;
        },
        eq() {
          return chain;
        },
        maybeSingle: async () => {
          if (table === 'customers') return harness.customer;
          if (table === 'tenant_operational_settings') {
            return { data: { sms_inbound_e164: harness.inbound }, error: null };
          }
          if (table === 'tenant_sms_conversations') {
            return { data: { id: 'conv-1' }, error: null };
          }
          return { data: null, error: null };
        },
        then(
          resolve: (value: { data: unknown; error: null }) => unknown,
          reject?: (reason: unknown) => unknown,
        ) {
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        },
      };
      return chain;
    },
  };
}

describe('startOfficeSmsConversation', () => {
  beforeEach(() => {
    harness.customer = {
      data: {
        id: 'cust-a',
        customer_identities: { phone: '+15555550123' },
        tenant_customer_profiles: { sms_transactional_opt_in: true },
      },
      error: null,
    };
    harness.smsAllowed = true;
    harness.inbound = '+15555550100';
    harness.optedOut = false;
    harness.send.mockReset();
    harness.send.mockResolvedValue({ ok: true, segmentCount: 1 });
  });

  it('does not text a customer outside this workspace', async () => {
    harness.customer = { data: null, error: null };
    const result = await startOfficeSmsConversation(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-other',
      body: 'On our way.',
    });
    expect(result.ok).toBe(false);
    expect(harness.send).not.toHaveBeenCalled();
  });

  it('refuses to start a text when the plan does not include texting', async () => {
    harness.smsAllowed = false;
    const result = await startOfficeSmsConversation(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      body: 'On our way.',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/Pro/i);
    expect(harness.send).not.toHaveBeenCalled();
  });

  it('refuses to start a text without opt-in', async () => {
    harness.customer.data!.tenant_customer_profiles.sms_transactional_opt_in = false;
    const result = await startOfficeSmsConversation(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      body: 'On our way.',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/opted in/i);
    expect(harness.send).not.toHaveBeenCalled();
  });

  it('refuses to start a text after STOP', async () => {
    harness.optedOut = true;
    const result = await startOfficeSmsConversation(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      body: 'On our way.',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/opted out/i);
    expect(harness.send).not.toHaveBeenCalled();
  });

  it('sends through the existing conversation reply path', async () => {
    const result = await startOfficeSmsConversation(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      body: 'On our way.',
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.delivery).toBe('Text sent.');
    expect(harness.send).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        toPhone: '+15555550123',
        body: 'On our way.',
      }),
    );
  });
});
