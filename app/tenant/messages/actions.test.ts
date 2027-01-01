import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  permissions: new Set<string>(['messages.view', 'messages.reply']),
  membership: {
    tenantId: 'tenant-a',
    tenantSlug: 'qa-pro',
    tenantName: 'QA Pro',
    role: 'owner' as 'owner' | 'viewer',
    roleId: null as string | null,
  },
  requestUpdate: vi.fn(),
  startPortal: vi.fn(),
  startText: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => harness.membership,
}));
vi.mock('@/lib/auth/session', () => ({
  getAuthContext: async () => ({ user: { id: 'user-staff' } }),
}));
vi.mock('@/lib/tenant/resolveMembershipPermissions', () => ({
  resolveMembershipPermissions: async () => harness.permissions,
  hasPermission: (permissions: ReadonlySet<string>, key: string) => permissions.has(key),
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({}),
  createTenantPortalDbClient: () => ({
    from: (table: string) => {
      if (table === 'customer_support_threads') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: 'thread-1', tenant_id: 'tenant-a', customer_id: 'cust-a' },
                }),
              }),
            }),
          }),
        };
      }
      return {
        update: (values: unknown) => {
          harness.requestUpdate(values);
          return {
            eq: () => ({
              eq: async () => ({ error: null }),
            }),
          };
        },
      };
    },
  }),
}));
vi.mock('@/lib/tenant/startTenantSupportThread', () => ({
  startTenantSupportThread: (admin: unknown, input: unknown) => harness.startPortal(admin, input),
}));
vi.mock('@/lib/sms/startOfficeSmsConversation', () => ({
  startOfficeSmsConversation: (admin: unknown, input: unknown) => harness.startText(admin, input),
}));
vi.mock('@/lib/messaging/supportMessageAuthor', () => ({
  loadSupportAuthorDisplayName: async () => 'Alex Office',
}));
vi.mock('@/lib/tenant/supportMessageNotifications', () => ({
  sendStaffSupportReplyNotification: async () => ({ status: 'sent' }),
}));
vi.mock('@/lib/messaging/supportPushNotifications', () => ({
  notifyCustomerOfStaffSupportReply: async () => ({ status: 'skipped', reason: 'no_subscription' }),
}));

import {
  markTenantPortalRequestAction,
  startTenantSupportThreadAction,
} from '@/app/tenant/messages/actions';

function form(fields: Record<string, string>) {
  const data = new FormData();
  data.set('tenant_slug', 'qa-pro');
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe('startTenantSupportThreadAction', () => {
  beforeEach(() => {
    harness.permissions = new Set(['messages.view', 'messages.reply']);
    harness.membership = {
      tenantId: 'tenant-a',
      tenantSlug: 'qa-pro',
      tenantName: 'QA Pro',
      role: 'owner',
      roleId: null,
    };
    harness.startPortal.mockReset();
    harness.startText.mockReset();
    harness.startPortal.mockResolvedValue({
      ok: true,
      threadId: 'thread-1',
      customerId: 'cust-a',
      delivery: 'Saved in the portal. Emailed the customer.',
    });
    harness.startText.mockResolvedValue({
      ok: true,
      conversationId: 'conv-1',
      customerId: 'cust-a',
      delivery: 'Text sent.',
    });
  });

  it('rejects a role that cannot reply', async () => {
    harness.permissions = new Set(['messages.view']);
    const result = await startTenantSupportThreadAction(
      form({ customer_id: 'cust-a', subject: 'Hello', body: 'Checking in.' }),
    );
    expect(result.error).toMatch(/not reply/i);
    expect(harness.startPortal).not.toHaveBeenCalled();
  });

  it('starts a portal thread for a member who can reply', async () => {
    const result = await startTenantSupportThreadAction(
      form({ customer_id: 'cust-a', subject: 'Hello', body: 'Checking in.' }),
    );
    expect(result.threadId).toBe('thread-1');
    expect(result.delivery).toMatch(/emailed/i);
    expect(harness.startPortal).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tenantId: 'tenant-a',
        customerId: 'cust-a',
        authorUserId: 'user-staff',
      }),
    );
  });

  it('starts a text only through the text path', async () => {
    const result = await startTenantSupportThreadAction(
      form({ customer_id: 'cust-a', body: 'On our way.', channel: 'text' }),
    );
    expect(result.conversationId).toBe('conv-1');
    expect(harness.startText).toHaveBeenCalled();
    expect(harness.startPortal).not.toHaveBeenCalled();
  });
});

describe('markTenantPortalRequestAction', () => {
  beforeEach(() => {
    harness.permissions = new Set(['messages.view', 'messages.reply']);
    harness.membership = {
      tenantId: 'tenant-a',
      tenantSlug: 'qa-pro',
      tenantName: 'QA Pro',
      role: 'viewer',
      roleId: 'role-office-staff',
    };
    harness.requestUpdate.mockReset();
  });

  it('lets Office staff with messages.reply mark a request handled', async () => {
    await expect(
      markTenantPortalRequestAction(
        form({
          thread_id: 'thread-1',
          status: 'handled',
          return_to: '/messages?thread=thread-1',
        }),
      ),
    ).rejects.toThrow('redirect:/messages?thread=thread-1');
    expect(harness.requestUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'handled' }),
    );
  });
});
