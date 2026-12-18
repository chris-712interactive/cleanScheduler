import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { SupportPushOperator } from '@/lib/messaging/supportPushAccess';
import {
  deleteOwnSupportPushSubscription,
  listSupportPushEndpoints,
  parseSupportPushSubscriptionBody,
  saveSupportPushSubscription,
} from '@/lib/messaging/supportPushStore';

type Row = {
  id: string;
  user_id: string;
  audience: string;
  tenant_id: string | null;
  endpoint: string;
  p256dh: string;
  auth_key: string;
  expiration_time: string | null;
  user_agent: string | null;
};

type Filter =
  | { op: 'eq'; column: string; value: unknown }
  | { op: 'is'; column: string; value: null }
  | { op: 'neq'; column: string; value: unknown };

const office: SupportPushOperator = {
  audience: 'tenant_office',
  userId: 'user-owner',
  tenantId: 'tenant-a',
};

const endpoint = 'https://push.example.test/sub/1';
const keys = { p256dh: 'a'.repeat(40), auth: 'b'.repeat(22) };

function matches(row: Row, filters: Filter[]): boolean {
  return filters.every((filter) => {
    const value = row[filter.column as keyof Row];
    if (filter.op === 'eq') return value === filter.value;
    if (filter.op === 'neq') return value !== filter.value;
    return value === null;
  });
}

function memoryClient(options?: { error?: { code: string; message: string } }) {
  const rows: Row[] = [];
  let seq = 0;

  function chain(filters: Filter[], mode: 'select' | 'delete') {
    const builder = {
      eq(column: string, value: unknown) {
        filters.push({ op: 'eq', column, value });
        return builder;
      },
      is(column: string, value: null) {
        filters.push({ op: 'is', column, value });
        return builder;
      },
      neq(column: string, value: unknown) {
        filters.push({ op: 'neq', column, value });
        return builder;
      },
      limit() {
        return builder;
      },
      then(
        resolve: (value: {
          data: Row[] | null;
          error: { code: string; message: string } | null;
        }) => void,
      ) {
        const error = options?.error ?? null;
        if (error) {
          resolve({ data: null, error });
          return;
        }
        if (mode === 'delete') {
          const kept = rows.filter((row) => !matches(row, filters));
          rows.splice(0, rows.length, ...kept);
          resolve({ data: null, error: null });
          return;
        }
        resolve({ data: rows.filter((row) => matches(row, filters)), error: null });
      },
    };
    return builder;
  }

  const client = {
    rows,
    from(table: string) {
      if (table !== 'support_push_subscriptions') throw new Error(table);
      return {
        upsert(row: Omit<Row, 'id'>) {
          if (options?.error) return Promise.resolve({ error: options.error });
          const existing = rows.find(
            (item) => item.user_id === row.user_id && item.endpoint === row.endpoint,
          );
          if (existing) Object.assign(existing, row);
          else rows.push({ ...row, id: `row-${++seq}` });
          return Promise.resolve({ error: null });
        },
        select() {
          return chain([], 'select');
        },
        delete() {
          return chain([], 'delete');
        },
      };
    },
  };

  return client as typeof client & { from: SupabaseClient<Database>['from'] };
}

describe('support push subscription CRUD', () => {
  it('parses a browser subscription and ignores a caller-supplied user', () => {
    const parsed = parseSupportPushSubscriptionBody(
      {
        endpoint,
        expirationTime: 1_800_000_000_000,
        userId: 'someone-else',
        tenantId: 'other-tenant',
        keys,
      },
      'Mozilla/5.0 test',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscription.endpoint).toBe(endpoint);
    expect(parsed.subscription.authKey).toBe(keys.auth);
    expect(parsed.subscription.userAgent).toBe('Mozilla/5.0 test');
    expect(parsed.subscription.expirationTime).toBe(new Date(1_800_000_000_000).toISOString());
  });

  it('rejects an http endpoint and short keys', () => {
    expect(
      parseSupportPushSubscriptionBody({ endpoint: 'http://push.example.test/a', keys }, null).ok,
    ).toBe(false);
    expect(
      parseSupportPushSubscriptionBody(
        { endpoint, keys: { p256dh: 'short', auth: keys.auth } },
        null,
      ).ok,
    ).toBe(false);
  });

  it('saves, lists, updates, and deletes only the signed-in operator', async () => {
    const client = memoryClient();
    const admin = client as unknown as SupabaseClient<Database>;
    const parsed = parseSupportPushSubscriptionBody({ endpoint, keys }, null);
    if (!parsed.ok) throw new Error('parse failed');

    const saved = await saveSupportPushSubscription(admin, office, parsed.subscription);
    expect(saved).toEqual({ ok: true });
    expect(client.rows[0]?.user_id).toBe('user-owner');
    expect(client.rows[0]?.tenant_id).toBe('tenant-a');
    expect(client.rows[0]?.audience).toBe('tenant_office');

    const updated = await saveSupportPushSubscription(admin, office, {
      ...parsed.subscription,
      authKey: 'c'.repeat(22),
    });
    expect(updated).toEqual({ ok: true });
    expect(client.rows).toHaveLength(1);
    expect(client.rows[0]?.auth_key).toBe('c'.repeat(22));

    const listed = await listSupportPushEndpoints(admin, office);
    expect(listed).toEqual({ ok: true, endpoints: [endpoint] });

    const other = await listSupportPushEndpoints(admin, {
      audience: 'tenant_office',
      userId: 'user-other',
      tenantId: 'tenant-a',
    });
    expect(other).toEqual({ ok: true, endpoints: [] });

    const removed = await deleteOwnSupportPushSubscription(admin, office.userId, endpoint);
    expect(removed).toEqual({ ok: true });
    expect(client.rows).toHaveLength(0);
  });

  it('does not delete another user subscription when the session user differs', async () => {
    const client = memoryClient();
    const admin = client as unknown as SupabaseClient<Database>;
    const parsed = parseSupportPushSubscriptionBody({ endpoint, keys }, null);
    if (!parsed.ok) throw new Error('parse failed');
    await saveSupportPushSubscription(admin, office, parsed.subscription);

    const removed = await deleteOwnSupportPushSubscription(admin, 'user-other', endpoint);
    expect(removed).toEqual({ ok: true });
    expect(client.rows).toHaveLength(1);
  });

  it('reports a missing table without throwing', async () => {
    const admin = memoryClient({
      error: { code: 'PGRST205', message: 'support_push_subscriptions schema cache' },
    }) as unknown as SupabaseClient<Database>;
    const parsed = parseSupportPushSubscriptionBody({ endpoint, keys }, null);
    if (!parsed.ok) throw new Error('parse failed');
    await expect(saveSupportPushSubscription(admin, office, parsed.subscription)).resolves.toEqual({
      ok: false,
      unavailable: true,
    });
    await expect(listSupportPushEndpoints(admin, office)).resolves.toEqual({
      ok: false,
      unavailable: true,
    });
  });

  it('refuses to delete a non-https endpoint', async () => {
    const admin = memoryClient() as unknown as SupabaseClient<Database>;
    await expect(
      deleteOwnSupportPushSubscription(admin, office.userId, 'http://push.example.test/a'),
    ).resolves.toEqual({
      ok: false,
      unavailable: false,
    });
  });
});
