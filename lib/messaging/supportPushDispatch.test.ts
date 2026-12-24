import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

const harness = vi.hoisted(() => ({
  suppressed: false,
  publicKey: 'public-key' as string | undefined,
  privateKey: 'private-key' as string | undefined,
  subject: 'mailto:support@example.test' as string | undefined,
  send: vi.fn(),
  rows: [] as Array<{
    id: string;
    user_id: string;
    endpoint: string;
    p256dh: string;
    auth_key: string;
    audience: string;
    tenant_id: string | null;
  }>,
  memberships: [] as Array<{
    user_id: string;
    tenant_id: string;
    role: string;
    is_active: boolean;
  }>,
  identities: [] as Array<{ id: string; auth_user_id: string }>,
  links: [] as Array<{ id: string; customer_identity_id: string; tenant_id: string }>,
  customers: [] as Array<{ id: string; customer_identity_id: string; tenant_id: string }>,
  authUsers: {} as Record<
    string,
    { app_metadata: Record<string, unknown>; user_metadata?: Record<string, unknown> }
  >,
  deleted: [] as string[],
}));

vi.mock('@/lib/env', () => ({
  serverEnv: new Proxy(
    {},
    {
      get(_target, prop: string) {
        if (prop === 'VAPID_PUBLIC_KEY') return harness.publicKey;
        if (prop === 'VAPID_PRIVATE_KEY') return harness.privateKey;
        if (prop === 'VAPID_SUBJECT') return harness.subject;
        return undefined;
      },
    },
  ),
}));

vi.mock('@/lib/outbound/suppression', () => ({
  isOutboundSuppressed: () => harness.suppressed,
}));

vi.mock('web-push', () => ({
  sendNotification: (...args: unknown[]) => harness.send(...args),
  WebPushError: class WebPushError extends Error {
    statusCode: number;
    endpoint: string;
    constructor(
      message: string,
      statusCode: number,
      _headers: unknown,
      _body: string,
      endpoint: string,
    ) {
      super(message);
      this.statusCode = statusCode;
      this.endpoint = endpoint;
    }
  },
}));

import { deliverSupportPushNotifications } from '@/lib/messaging/supportPushDispatch';
import { dispatchSupportPushAlert } from '@/lib/messaging/supportPushDispatch';

const threadId = '11111111-1111-4111-8111-111111111111';
const path = `/messages?thread=${threadId}`;

function matchesFilters(
  row: Record<string, unknown>,
  filters: Array<{ op: 'eq' | 'neq' | 'is' | 'in'; column: string; value: unknown }>,
): boolean {
  return filters.every((filter) => {
    const value = row[filter.column];
    if (filter.op === 'eq') return value === filter.value;
    if (filter.op === 'neq') return value !== filter.value;
    if (filter.op === 'in') return Array.isArray(filter.value) && filter.value.includes(value);
    return value === null;
  });
}

function adminClient(): SupabaseClient<Database> {
  function selectBuilder(source: () => Array<Record<string, unknown>>) {
    const filters: Array<{ op: 'eq' | 'neq' | 'is' | 'in'; column: string; value: unknown }> = [];
    const builder = {
      eq(column: string, value: unknown) {
        filters.push({ op: 'eq', column, value });
        return builder;
      },
      neq(column: string, value: unknown) {
        filters.push({ op: 'neq', column, value });
        return builder;
      },
      is(column: string, value: unknown) {
        filters.push({ op: 'is', column, value });
        return builder;
      },
      in(column: string, value: unknown) {
        filters.push({ op: 'in', column, value });
        return builder;
      },
      limit() {
        return builder;
      },
      then(resolve: (value: { data: Array<Record<string, unknown>>; error: null }) => void) {
        resolve({ data: source().filter((row) => matchesFilters(row, filters)), error: null });
      },
    };
    return builder;
  }

  return {
    from(table: string) {
      if (table === 'tenant_memberships') {
        return {
          select() {
            return selectBuilder(() => harness.memberships);
          },
        };
      }
      if (
        table === 'customer_identities' ||
        table === 'customer_tenant_links' ||
        table === 'customers'
      ) {
        const source = () =>
          table === 'customer_identities'
            ? harness.identities
            : table === 'customer_tenant_links'
              ? harness.links
              : harness.customers;
        return {
          select() {
            const filters: Array<{
              op: 'eq' | 'neq' | 'is' | 'in';
              column: string;
              value: unknown;
            }> = [];
            const builder = {
              eq(column: string, value: unknown) {
                filters.push({ op: 'eq', column, value });
                return builder;
              },
              async maybeSingle() {
                const row =
                  source().find((item) =>
                    matchesFilters(item as unknown as Record<string, unknown>, filters),
                  ) ?? null;
                return { data: row, error: null };
              },
            };
            return builder;
          },
        };
      }
      if (table !== 'support_push_subscriptions') throw new Error(table);
      return {
        select() {
          return selectBuilder(() => harness.rows);
        },
        delete() {
          const filters: Array<{ op: 'eq' | 'in'; column: string; value: unknown }> = [];
          const builder = {
            eq(column: string, value: unknown) {
              filters.push({ op: 'eq', column, value });
              return builder;
            },
            in(column: string, value: unknown) {
              filters.push({ op: 'in', column, value });
              return builder;
            },
            then(resolve: (value: { error: null }) => void) {
              const removed = harness.rows.filter((row) =>
                matchesFilters(row as unknown as Record<string, unknown>, filters),
              );
              for (const row of removed) harness.deleted.push(row.id);
              const removedIds = new Set(removed.map((row) => row.id));
              harness.rows = harness.rows.filter((row) => !removedIds.has(row.id));
              resolve({ error: null });
            },
          };
          return builder;
        },
      };
    },
    auth: {
      admin: {
        getUserById: async (userId: string) => {
          const user = harness.authUsers[userId];
          if (!user) {
            return { data: { user: null }, error: { message: 'User not found', status: 404 } };
          }
          return {
            data: {
              user: {
                id: userId,
                app_metadata: user.app_metadata,
                user_metadata: user.user_metadata ?? {},
              },
            },
            error: null,
          };
        },
      },
    },
  } as unknown as SupabaseClient<Database>;
}

describe('support push dispatch', () => {
  beforeEach(() => {
    harness.suppressed = false;
    harness.publicKey = 'public-key';
    harness.privateKey = 'private-key';
    harness.subject = 'mailto:support@example.test';
    harness.send.mockReset();
    harness.send.mockResolvedValue({ statusCode: 201, body: '', headers: {} });
    harness.deleted = [];
    harness.memberships = [
      { user_id: 'owner-1', tenant_id: 'tenant-a', role: 'owner', is_active: true },
      { user_id: 'admin-2', tenant_id: 'tenant-a', role: 'admin', is_active: true },
      { user_id: 'admin-3', tenant_id: 'tenant-a', role: 'admin', is_active: true },
    ];
    harness.authUsers = {};
    harness.identities = [];
    harness.links = [];
    harness.customers = [];
    harness.rows = [
      {
        id: 'sub-1',
        user_id: 'owner-1',
        endpoint: 'https://push.example.test/1',
        p256dh: 'a'.repeat(40),
        auth_key: 'b'.repeat(22),
        audience: 'tenant_office',
        tenant_id: 'tenant-a',
      },
      {
        id: 'sub-author',
        user_id: 'customer-1',
        endpoint: 'https://push.example.test/author',
        p256dh: 'a'.repeat(40),
        auth_key: 'b'.repeat(22),
        audience: 'tenant_office',
        tenant_id: 'tenant-a',
      },
    ];
  });

  it('does not call the push client when outbound is suppressed', async () => {
    const send = vi.fn();
    const result = await deliverSupportPushNotifications({
      suppressed: true,
      configured: true,
      path,
      title: 'New customer message',
      body: 'Hello',
      tag: threadId,
      targets: [
        {
          id: 'sub-1',
          endpoint: 'https://push.example.test/1',
          p256dh: 'a'.repeat(40),
          authKey: 'b'.repeat(22),
        },
      ],
      send,
      remove: async () => {},
    });
    expect(result.skipped).toBe('suppressed');
    expect(send).not.toHaveBeenCalled();

    harness.suppressed = true;
    await dispatchSupportPushAlert(adminClient(), {
      audience: 'tenant_office',
      tenantId: 'tenant-a',
      excludeUserId: 'customer-1',
      title: 'New customer message',
      body: 'Hello',
      path,
      tag: threadId,
    });
    expect(harness.send).not.toHaveBeenCalled();
  });

  it('does not call the push client when VAPID keys are unset', async () => {
    harness.publicKey = undefined;
    harness.privateKey = undefined;
    harness.subject = undefined;
    await dispatchSupportPushAlert(adminClient(), {
      audience: 'tenant_office',
      tenantId: 'tenant-a',
      excludeUserId: null,
      title: 'New customer message',
      body: 'Hello',
      path,
      tag: threadId,
    });
    expect(harness.send).not.toHaveBeenCalled();
  });

  it('sends to other operators and prunes expired subscriptions', async () => {
    const { WebPushError } = await import('web-push');
    harness.rows.push({
      id: 'sub-expired',
      user_id: 'admin-2',
      endpoint: 'https://push.example.test/expired',
      p256dh: 'c'.repeat(40),
      auth_key: 'd'.repeat(22),
      audience: 'tenant_office',
      tenant_id: 'tenant-a',
    });
    harness.send.mockImplementation(async (subscription: { endpoint: string }) => {
      if (subscription.endpoint.endsWith('/expired')) {
        throw new WebPushError('gone', 410, {}, '', subscription.endpoint);
      }
      if (subscription.endpoint.endsWith('/missing')) {
        throw new WebPushError('missing', 404, {}, '', subscription.endpoint);
      }
      return { statusCode: 201, body: '', headers: {} };
    });
    harness.rows.push({
      id: 'sub-missing',
      user_id: 'admin-3',
      endpoint: 'https://push.example.test/missing',
      p256dh: 'e'.repeat(40),
      auth_key: 'f'.repeat(22),
      audience: 'tenant_office',
      tenant_id: 'tenant-a',
    });

    const result = await dispatchSupportPushAlert(adminClient(), {
      audience: 'tenant_office',
      tenantId: 'tenant-a',
      excludeUserId: 'customer-1',
      title: 'New customer message',
      body: 'The kitchen needs a note',
      path,
      tag: threadId,
    });

    expect(result.sent).toBe(1);
    expect(result.pruned).toBe(2);
    expect(harness.deleted.sort()).toEqual(['sub-expired', 'sub-missing']);
    expect(harness.rows.map((row) => row.id).sort()).toEqual(['sub-1', 'sub-author']);
    const payload = JSON.parse(String(harness.send.mock.calls[0]?.[1])) as { path: string };
    expect(payload.path).toBe(path);
  });

  it('keeps going when one send throws', async () => {
    const remove = vi.fn();
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ ok: true, statusCode: 201 });
    const result = await deliverSupportPushNotifications({
      suppressed: false,
      configured: true,
      path,
      title: 'New customer message',
      body: 'Hello',
      tag: threadId,
      targets: [
        {
          id: 'a',
          endpoint: 'https://push.example.test/a',
          p256dh: 'a'.repeat(40),
          authKey: 'b'.repeat(22),
        },
        {
          id: 'b',
          endpoint: 'https://push.example.test/b',
          p256dh: 'a'.repeat(40),
          authKey: 'b'.repeat(22),
        },
      ],
      send,
      remove,
    });
    expect(result.sent).toBe(1);
    expect(remove).not.toHaveBeenCalled();
  });

  it('does not push to a demoted employee and deletes that subscription', async () => {
    harness.rows = [
      {
        id: 'sub-demoted',
        user_id: 'former-admin',
        endpoint: 'https://push.example.test/demoted',
        p256dh: 'a'.repeat(40),
        auth_key: 'b'.repeat(22),
        audience: 'tenant_office',
        tenant_id: 'tenant-a',
      },
    ];
    harness.memberships = [
      { user_id: 'former-admin', tenant_id: 'tenant-a', role: 'employee', is_active: true },
    ];

    const result = await dispatchSupportPushAlert(adminClient(), {
      audience: 'tenant_office',
      tenantId: 'tenant-a',
      excludeUserId: null,
      title: 'New customer message',
      body: 'Hello',
      path,
      tag: threadId,
    });

    expect(result.sent).toBe(0);
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.deleted).toEqual(['sub-demoted']);
    expect(harness.rows).toHaveLength(0);
  });

  it('does not push to an inactive owner and deletes that subscription', async () => {
    harness.rows = [
      {
        id: 'sub-inactive',
        user_id: 'paused-owner',
        endpoint: 'https://push.example.test/inactive',
        p256dh: 'a'.repeat(40),
        auth_key: 'b'.repeat(22),
        audience: 'tenant_office',
        tenant_id: 'tenant-a',
      },
    ];
    harness.memberships = [
      { user_id: 'paused-owner', tenant_id: 'tenant-a', role: 'owner', is_active: false },
    ];

    const result = await dispatchSupportPushAlert(adminClient(), {
      audience: 'tenant_office',
      tenantId: 'tenant-a',
      excludeUserId: null,
      title: 'New customer message',
      body: 'Hello',
      path,
      tag: threadId,
    });

    expect(result.sent).toBe(0);
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.deleted).toEqual(['sub-inactive']);
    expect(harness.rows).toHaveLength(0);
  });

  it('does not push to a former platform admin and ignores user_metadata', async () => {
    harness.rows = [
      {
        id: 'sub-former-staff',
        user_id: 'former-staff',
        endpoint: 'https://push.example.test/staff',
        p256dh: 'a'.repeat(40),
        auth_key: 'b'.repeat(22),
        audience: 'platform_admin',
        tenant_id: null,
      },
    ];
    harness.authUsers = {
      'former-staff': {
        app_metadata: { app_role: 'employee' },
        user_metadata: { app_role: 'super_admin' },
      },
    };

    const result = await dispatchSupportPushAlert(adminClient(), {
      audience: 'platform_admin',
      tenantId: null,
      excludeUserId: null,
      title: 'New workspace support message',
      body: 'Hello',
      path: '/support?ticket=11111111-1111-4111-8111-111111111111',
      tag: threadId,
    });

    expect(result.sent).toBe(0);
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.deleted).toEqual(['sub-former-staff']);
    expect(harness.rows).toHaveLength(0);
  });

  it('sends a staff reply only to that customer portal identity', async () => {
    harness.identities = [{ id: 'ident-1', auth_user_id: 'customer-user' }];
    harness.rows = [
      {
        id: 'sub-customer',
        user_id: 'customer-user',
        endpoint: 'https://push.example.test/customer',
        p256dh: 'a'.repeat(40),
        auth_key: 'b'.repeat(22),
        audience: 'customer_portal',
        tenant_id: null,
      },
      {
        id: 'sub-other-customer',
        user_id: 'other-customer',
        endpoint: 'https://push.example.test/other',
        p256dh: 'a'.repeat(40),
        auth_key: 'b'.repeat(22),
        audience: 'customer_portal',
        tenant_id: null,
      },
    ];

    const result = await dispatchSupportPushAlert(adminClient(), {
      audience: 'customer_portal',
      tenantId: 'tenant-a',
      excludeUserId: 'staff-1',
      targetUserId: 'customer-user',
      title: 'New message from your provider',
      body: 'Hello',
      path: `/messages/${threadId}`,
      tag: threadId,
    });

    expect(result.sent).toBe(1);
    expect(harness.send).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(harness.send.mock.calls[0]?.[1])) as { path: string };
    expect(payload.path).toBe(`/messages/${threadId}`);
  });
});
