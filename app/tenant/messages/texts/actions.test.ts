import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  permissions: new Set<string>(['messages.view', 'messages.reply']),
  conversation: {
    data: { id: 'conv-1', contact_phone_e164: '+15555550123' },
    error: null,
  } as { data: { id: string; contact_phone_e164: string } | null; error: null },
  send: vi.fn(async (input: unknown) => {
    void input;
    return { ok: true as const, segmentCount: 1 };
  }),
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-a',
    tenantSlug: 'qa-pro',
    tenantName: 'QA Pro',
    role: 'owner',
    roleId: null,
  }),
}));
vi.mock('@/lib/tenant/resolveMembershipPermissions', () => ({
  resolveMembershipPermissions: async () => harness.permissions,
  hasPermission: (permissions: ReadonlySet<string>, key: string) => permissions.has(key),
}));
vi.mock('@/lib/sms/sendConversationReply', () => ({
  sendConversationReply: (input: unknown) => harness.send(input),
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from(table: string) {
      const chain = {
        select() {
          return chain;
        },
        eq() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        maybeSingle: async () => {
          if (table === 'tenant_sms_conversations') return harness.conversation;
          return { data: { channel: 'sms' }, error: null };
        },
      };
      return chain;
    },
  }),
}));

import { replyToSmsConversationAction } from '@/app/tenant/messages/texts/actions';

function form(body: string, conversationId = 'conv-1') {
  const data = new FormData();
  data.set('tenant_slug', 'qa-pro');
  data.set('conversation_id', conversationId);
  data.set('body', body);
  return data;
}

describe('replyToSmsConversationAction', () => {
  beforeEach(() => {
    harness.permissions = new Set(['messages.view', 'messages.reply']);
    harness.conversation = {
      data: { id: 'conv-1', contact_phone_e164: '+15555550123' },
      error: null,
    };
    harness.send.mockClear();
    harness.send.mockResolvedValue({ ok: true, segmentCount: 1 });
  });

  it('rejects a role that cannot reply', async () => {
    harness.permissions = new Set(['messages.view']);
    const result = await replyToSmsConversationAction({}, form('On our way.'));
    expect(result.error).toMatch(/not reply/i);
    expect(harness.send).not.toHaveBeenCalled();
  });

  it('does not send when the conversation is outside this workspace', async () => {
    harness.conversation = { data: null, error: null };
    const result = await replyToSmsConversationAction({}, form('On our way.', 'conv-other'));
    expect(result.error).toMatch(/could not be found/i);
    expect(harness.send).not.toHaveBeenCalled();
  });

  it('sends through the workspace reply path for a member who can reply', async () => {
    const result = await replyToSmsConversationAction({}, form('On our way.'));
    expect(result.success).toBe('Reply sent.');
    expect(harness.send).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        toPhone: '+15555550123',
        body: 'On our way.',
      }),
    );
  });
});
