import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  permissions: new Set<string>(['messages.view', 'messages.reply']),
  startPortal: vi.fn(),
  startText: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-a',
    tenantSlug: 'qa-pro',
    tenantName: 'QA Pro',
    role: 'owner',
    roleId: null,
  }),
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
  createTenantPortalDbClient: () => ({}),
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

import { startTenantSupportThreadAction } from '@/app/tenant/messages/actions';

function form(fields: Record<string, string>) {
  const data = new FormData();
  data.set('tenant_slug', 'qa-pro');
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe('startTenantSupportThreadAction', () => {
  beforeEach(() => {
    harness.permissions = new Set(['messages.view', 'messages.reply']);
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
