import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  send: vi.fn(),
  suppressed: false,
  notifyAddress: 'founder@example.test' as string | undefined,
  ticketInserts: 0,
  messageInserts: 0,
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Cleaning',
    role: 'owner',
    roleId: null,
  }),
}));
vi.mock('@/lib/auth/session', () => ({
  getAuthContext: async () => ({ user: { id: 'owner-1' } }),
}));
vi.mock('@/lib/env', () => ({
  serverEnv: new Proxy(
    {},
    {
      get(_target, prop: string) {
        if (prop === 'PLATFORM_SUPPORT_NOTIFY_EMAIL') return harness.notifyAddress;
        return undefined;
      },
    },
  ),
}));
vi.mock('@/lib/outbound/suppression', () => ({
  isOutboundSuppressed: () => harness.suppressed,
}));
vi.mock('@/lib/portal/publicOrigin', () => ({
  getPublicOrigin: (subdomain: string | null) =>
    subdomain ? `https://${subdomain}.example.test` : 'https://example.test',
}));
vi.mock('@/lib/email/resend', () => ({
  sendTransactionalEmail: (payload: {
    to: string;
    subject: string;
    text: string;
    idempotencyKey: string;
  }) => harness.send(payload),
}));
vi.mock('@/lib/supabase/server', () => ({
  createTenantPortalDbClient: () => ({
    from(table: string) {
      if (table === 'platform_support_tickets') {
        return {
          insert() {
            return {
              select() {
                return {
                  async single() {
                    harness.ticketInserts += 1;
                    return { data: { id: 'ticket-1' }, error: null };
                  },
                };
              },
            };
          },
          select() {
            return {
              eq() {
                return this;
              },
              async maybeSingle() {
                return {
                  data: {
                    id: 'ticket-1',
                    status: 'waiting_on_tenant',
                    subject: 'Billing question',
                    category: 'billing',
                  },
                  error: null,
                };
              },
            };
          },
          update() {
            return {
              async eq() {
                return { error: null };
              },
            };
          },
        };
      }
      if (table === 'platform_support_messages') {
        return {
          insert() {
            harness.messageInserts += 1;
            return {
              select() {
                return {
                  async single() {
                    return { data: { id: 'message-2' }, error: null };
                  },
                };
              },
              then(resolve: (value: { error: null }) => void) {
                resolve({ error: null });
              },
            };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

import {
  createTenantPlatformSupportTicketAction,
  replyToTenantPlatformSupportTicketAction,
} from './actions';

function form(): FormData {
  const data = new FormData();
  data.set('tenant_slug', 'acme');
  data.set('subject', 'Billing question');
  data.set('category', 'billing');
  data.set('body', 'The last invoice looks wrong.');
  data.set('return_to', '/settings/support');
  return data;
}

describe('createTenantPlatformSupportTicketAction', () => {
  beforeEach(() => {
    harness.send.mockReset();
    harness.send.mockResolvedValue({ ok: true });
    harness.suppressed = false;
    harness.notifyAddress = 'founder@example.test';
    harness.ticketInserts = 0;
    harness.messageInserts = 0;
  });

  it('emails the configured founder address after the ticket is saved', async () => {
    await expect(createTenantPlatformSupportTicketAction(form())).rejects.toThrow(
      'REDIRECT:/settings/support?ticket=ticket-1',
    );

    expect(harness.ticketInserts).toBe(1);
    expect(harness.messageInserts).toBe(1);
    expect(harness.send).toHaveBeenCalledTimes(1);
    const payload = harness.send.mock.calls[0]?.[0] as {
      to: string;
      subject: string;
      text: string;
      idempotencyKey: string;
    };
    expect(payload.to).toBe('founder@example.test');
    expect(payload.subject).toContain('Billing question');
    expect(payload.text).toContain('Acme Cleaning');
    expect(payload.idempotencyKey).toBe('platform-support-ticket-ticket-1');
  });

  it('still opens the ticket when mail sending fails', async () => {
    harness.send.mockResolvedValueOnce({ ok: false, error: 'smtp down' });

    await expect(createTenantPlatformSupportTicketAction(form())).rejects.toThrow(
      'REDIRECT:/settings/support?ticket=ticket-1',
    );
    expect(harness.ticketInserts).toBe(1);
    expect(harness.messageInserts).toBe(1);
  });

  it('still opens the ticket when the mailer throws', async () => {
    harness.send.mockRejectedValue(new Error('network'));

    await expect(createTenantPlatformSupportTicketAction(form())).rejects.toThrow(
      'REDIRECT:/settings/support?ticket=ticket-1',
    );
    expect(harness.ticketInserts).toBe(1);
  });

  it('skips mail when outbound is suppressed and still opens the ticket', async () => {
    harness.suppressed = true;

    await expect(createTenantPlatformSupportTicketAction(form())).rejects.toThrow(
      'REDIRECT:/settings/support?ticket=ticket-1',
    );
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.ticketInserts).toBe(1);
  });

  it('skips mail when no founder address is configured', async () => {
    harness.notifyAddress = undefined;

    await expect(createTenantPlatformSupportTicketAction(form())).rejects.toThrow(
      'REDIRECT:/settings/support?ticket=ticket-1',
    );
    expect(harness.send).not.toHaveBeenCalled();
  });
});

function replyForm(): FormData {
  const data = new FormData();
  data.set('tenant_slug', 'acme');
  data.set('ticket_id', 'ticket-1');
  data.set('body', 'Here is the invoice number.');
  data.set('return_to', '/settings/support');
  return data;
}

describe('replyToTenantPlatformSupportTicketAction', () => {
  beforeEach(() => {
    harness.send.mockReset();
    harness.send.mockResolvedValue({ ok: true });
    harness.suppressed = false;
    harness.notifyAddress = 'founder@example.test';
    harness.ticketInserts = 0;
    harness.messageInserts = 0;
  });

  it('emails the founder address after a tenant reply is saved', async () => {
    await expect(replyToTenantPlatformSupportTicketAction(replyForm())).rejects.toThrow(
      'REDIRECT:/settings/support',
    );

    expect(harness.messageInserts).toBe(1);
    expect(harness.send).toHaveBeenCalledTimes(1);
    const payload = harness.send.mock.calls[0]?.[0] as {
      to: string;
      subject: string;
      text: string;
      idempotencyKey: string;
    };
    expect(payload.to).toBe('founder@example.test');
    expect(payload.subject).toContain('Billing question');
    expect(payload.text).toContain('replied on a platform support ticket');
    expect(payload.idempotencyKey).toBe('platform-support-ticket-reply-message-2');
  });

  it('skips reply mail when outbound is suppressed', async () => {
    harness.suppressed = true;

    await expect(replyToTenantPlatformSupportTicketAction(replyForm())).rejects.toThrow(
      'REDIRECT:/settings/support',
    );
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.messageInserts).toBe(1);
  });
});
