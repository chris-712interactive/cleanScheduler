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

function adminClient(): SupabaseClient<Database> {
  const filters: Array<{ op: 'eq' | 'neq' | 'is'; column: string; value: unknown }> = [];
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
    limit() {
      return builder;
    },
    then(resolve: (value: { data: typeof harness.rows | null; error: null }) => void) {
      const data = harness.rows.filter((row) =>
        filters.every((filter) => {
          const value = row[filter.column as keyof typeof row];
          if (filter.op === 'eq') return value === filter.value;
          if (filter.op === 'neq') return value !== filter.value;
          return value === null;
        }),
      );
      resolve({ data, error: null });
    },
  };

  return {
    from(table: string) {
      if (table !== 'support_push_subscriptions') throw new Error(table);
      return {
        select() {
          filters.length = 0;
          return builder;
        },
        delete() {
          return {
            eq(_column: string, id: string) {
              harness.deleted.push(id);
              harness.rows = harness.rows.filter((row) => row.id !== id);
              return Promise.resolve({ error: null });
            },
          };
        },
      };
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
});
