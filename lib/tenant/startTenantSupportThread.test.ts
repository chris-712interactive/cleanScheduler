import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  customer: {
    data: {
      id: 'cust-a',
      customer_identities: { email: 'pat@example.test', auth_user_id: 'user-c' },
    },
    error: null,
  } as {
    data: {
      id: string;
      customer_identities: { email: string | null; auth_user_id: string | null };
    } | null;
    error: null;
  },
  insertedThread: { tenant_id: '', customer_id: '', subject: '' },
  invite: vi.fn(),
  email: vi.fn(),
  push: vi.fn(),
  recentThread: null as { id: string } | null,
}));

vi.mock('@/lib/messaging/supportMessageAuthor', () => ({
  loadSupportAuthorDisplayName: async () => 'Alex Office',
}));
vi.mock('@/lib/tenant/customerPortalInvite', () => ({
  ensureCustomerPortalInvite: (input: unknown) => harness.invite(input),
}));
vi.mock('@/lib/tenant/supportMessageNotifications', () => ({
  sendStaffSupportReplyNotification: (admin: unknown, input: unknown) =>
    harness.email(admin, input),
}));
vi.mock('@/lib/messaging/supportPushNotifications', () => ({
  notifyCustomerOfStaffSupportReply: (admin: unknown, input: unknown) => harness.push(admin, input),
}));

import { startTenantSupportThread } from './startTenantSupportThread';

function adminClient() {
  return {
    from(table: string) {
      const chain = {
        select() {
          return chain;
        },
        insert(row: Record<string, unknown>) {
          if (table === 'customer_support_threads') {
            harness.insertedThread = {
              tenant_id: String(row.tenant_id ?? ''),
              customer_id: String(row.customer_id ?? ''),
              subject: String(row.subject ?? ''),
            };
          }
          return chain;
        },
        eq() {
          return chain;
        },
        gte() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        maybeSingle: async () => {
          if (table === 'customers') return harness.customer;
          if (table === 'customer_support_threads') {
            return { data: harness.recentThread, error: null };
          }
          return { data: null, error: null };
        },
        single: async () => {
          if (table === 'customer_support_threads') {
            return { data: { id: 'thread-1' }, error: null };
          }
          return { data: null, error: { message: 'missing' } };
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

describe('startTenantSupportThread', () => {
  beforeEach(() => {
    harness.customer = {
      data: {
        id: 'cust-a',
        customer_identities: { email: 'pat@example.test', auth_user_id: 'user-c' },
      },
      error: null,
    };
    harness.recentThread = null;
    harness.invite.mockReset();
    harness.email.mockReset();
    harness.push.mockReset();
    harness.email.mockResolvedValue({ status: 'sent' });
    harness.push.mockResolvedValue({ status: 'skipped', reason: 'no_subscription' });
    harness.invite.mockResolvedValue({
      ok: true,
      alreadyLinked: false,
      token: 'tok',
      acceptUrl: 'https://my.example.test/complete-invite?token=tok',
      email: 'pat@example.test',
      emailed: false,
    });
  });

  it('does not start a thread for a customer outside this workspace', async () => {
    harness.customer = { data: null, error: null };
    const result = await startTenantSupportThread(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-other',
      authorUserId: 'user-staff',
      subject: 'Visit window',
      body: 'Can we come Thursday?',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/could not be found/i);
    expect(harness.email).not.toHaveBeenCalled();
  });

  it('creates a staff-authored thread and emails a linked customer', async () => {
    const result = await startTenantSupportThread(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      authorUserId: 'user-staff',
      subject: 'Visit window',
      body: 'Can we come Thursday?',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.threadId).toBe('thread-1');
      expect(result.delivery).toMatch(/emailed the customer/i);
    }
    expect(harness.insertedThread).toEqual({
      tenant_id: 'tenant-a',
      customer_id: 'cust-a',
      subject: 'Visit window',
    });
    expect(harness.invite).not.toHaveBeenCalled();
  });

  it('refuses a duplicate office-started thread for the same customer and subject', async () => {
    harness.recentThread = { id: 'thread-existing' };
    const result = await startTenantSupportThread(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      authorUserId: 'user-staff',
      subject: 'Visit window',
      body: 'Can we come Thursday?',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/just started/i);
    expect(harness.email).not.toHaveBeenCalled();
  });

  it('includes a portal invite when the customer has no login', async () => {
    harness.customer = {
      data: {
        id: 'cust-a',
        customer_identities: { email: 'pat@example.test', auth_user_id: null },
      },
      error: null,
    };
    const result = await startTenantSupportThread(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      authorUserId: 'user-staff',
      subject: 'Visit window',
      body: 'Can we come Thursday?',
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.delivery).toMatch(/portal invite/i);
    expect(harness.invite).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        customerId: 'cust-a',
        sendEmail: false,
      }),
    );
    expect(harness.email).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        portalInviteUrl: 'https://my.example.test/complete-invite?token=tok',
      }),
    );
  });

  it('emails the existing invite token when the message email does not go out', async () => {
    harness.customer = {
      data: {
        id: 'cust-a',
        customer_identities: { email: 'pat@example.test', auth_user_id: null },
      },
      error: null,
    };
    harness.email.mockResolvedValue({ status: 'skipped', reason: 'disabled' });
    harness.invite
      .mockResolvedValueOnce({
        ok: true,
        alreadyLinked: false,
        token: 'tok',
        acceptUrl: 'https://my.example.test/complete-invite?token=tok',
        email: 'pat@example.test',
        emailed: false,
      })
      .mockResolvedValueOnce({
        ok: true,
        alreadyLinked: false,
        token: 'tok',
        acceptUrl: 'https://my.example.test/complete-invite?token=tok',
        email: 'pat@example.test',
        emailed: true,
      });
    const result = await startTenantSupportThread(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      authorUserId: 'user-staff',
      subject: 'Visit window',
      body: 'Can we come Thursday?',
    });
    expect(result.ok).toBe(true);
    expect(harness.invite).toHaveBeenNthCalledWith(2, expect.objectContaining({ sendEmail: true }));
    if (result.ok) expect(result.delivery).toMatch(/portal invite was emailed/i);
  });

  it('says the invite was not emailed when the fallback returns emailed false', async () => {
    harness.customer = {
      data: {
        id: 'cust-a',
        customer_identities: { email: 'pat@example.test', auth_user_id: null },
      },
      error: null,
    };
    harness.email.mockResolvedValue({ status: 'skipped', reason: 'disabled' });
    const result = await startTenantSupportThread(adminClient() as never, {
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      authorUserId: 'user-staff',
      subject: 'Visit window',
      body: 'Can we come Thursday?',
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.delivery).toMatch(/invite email was not sent/i);
  });
});
