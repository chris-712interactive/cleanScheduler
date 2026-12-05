import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({
  serverEnv: { SENT_WEBHOOK_SECRET: 'whsec_dGVzdA==' },
}));

import { handleSentWebhookEvent, sentDeliveryStatusAdvances } from '@/lib/sms/handleSentWebhook';

type SmsRow = {
  id: string;
  created_at: string;
  provider_message_id: string;
  delivery_status: string | null;
};

function deliveryBody(messageId: string, status: string): string {
  return JSON.stringify({
    field: 'message',
    payload: { message_id: messageId, message_status: status },
  });
}

function createAdmin(rows: SmsRow[], options?: { updateFailures?: number }) {
  const seen = new Set<string>();
  const updates: { id: string; delivery_status: string }[] = [];
  const releases: string[] = [];
  let updateFailures = options?.updateFailures ?? 0;

  const admin = {
    updates,
    releases,
    from(table: string) {
      if (table === 'sent_webhook_events') {
        return {
          delete() {
            return {
              eq(column: string, value: string) {
                if (column !== 'webhook_id') throw new Error(column);
                releases.push(value);
                seen.delete(value);
                return Promise.resolve({ data: null, error: null });
              },
            };
          },
        };
      }

      if (table !== 'tenant_sms_messages') throw new Error(table);

      return {
        select(columns: string) {
          if (columns !== 'id, delivery_status') throw new Error(columns);
          const state: { provider?: string; orders: [string, boolean][] } = { orders: [] };
          const chain = {
            eq(column: string, value: string) {
              if (column !== 'provider_message_id') throw new Error(column);
              state.provider = value;
              return chain;
            },
            order(column: string, options: { ascending: boolean }) {
              state.orders.push([column, options.ascending]);
              return chain;
            },
            limit(count: number) {
              const matched = rows
                .filter((row) => row.provider_message_id === state.provider)
                .sort((left, right) => {
                  for (const [column, ascending] of state.orders) {
                    const leftValue = column === 'created_at' ? left.created_at : left.id;
                    const rightValue = column === 'created_at' ? right.created_at : right.id;
                    if (leftValue === rightValue) continue;
                    const compared = leftValue < rightValue ? -1 : 1;
                    return ascending ? compared : -compared;
                  }
                  return 0;
                })
                .slice(0, count)
                .map((row) => ({ id: row.id, delivery_status: row.delivery_status }));
              return Promise.resolve({ data: matched, error: null });
            },
          };
          return chain;
        },
        update(payload: { delivery_status: string }) {
          return {
            eq(column: string, value: string) {
              if (column !== 'id') throw new Error(`update filter ${column}`);
              return {
                select(columns: string) {
                  if (columns !== 'id') throw new Error(columns);
                  if (updateFailures > 0) {
                    updateFailures -= 1;
                    return Promise.resolve({ data: null, error: { message: 'update failed' } });
                  }
                  const row = rows.find((item) => item.id === value);
                  if (!row) return Promise.resolve({ data: [], error: null });
                  row.delivery_status = payload.delivery_status;
                  updates.push({ id: value, delivery_status: payload.delivery_status });
                  return Promise.resolve({ data: [{ id: value }], error: null });
                },
              };
            },
          };
        },
      };
    },
    rpc(name: string, args: { p_webhook_id: string }) {
      if (name !== 'claim_sent_webhook') {
        return Promise.resolve({ data: null, error: { message: name } });
      }
      const id = args.p_webhook_id.trim();
      if (!id || seen.has(id)) return Promise.resolve({ data: false, error: null });
      seen.add(id);
      return Promise.resolve({ data: true, error: null });
    },
  };

  return admin;
}

describe('sentDeliveryStatusAdvances', () => {
  it('follows queued, sent, delivered, then read, and allows failed only before delivery', () => {
    expect(sentDeliveryStatusAdvances(null, 'queued')).toBe(true);
    expect(sentDeliveryStatusAdvances('queued', 'sent')).toBe(true);
    expect(sentDeliveryStatusAdvances('sent', 'delivered')).toBe(true);
    expect(sentDeliveryStatusAdvances('delivered', 'read')).toBe(true);
    expect(sentDeliveryStatusAdvances('queued', 'failed')).toBe(true);
    expect(sentDeliveryStatusAdvances('sent', 'failed')).toBe(true);
    expect(sentDeliveryStatusAdvances('delivered', 'sent')).toBe(false);
    expect(sentDeliveryStatusAdvances('delivered', 'failed')).toBe(false);
    expect(sentDeliveryStatusAdvances('read', 'delivered')).toBe(false);
    expect(sentDeliveryStatusAdvances('failed', 'delivered')).toBe(false);
    expect(sentDeliveryStatusAdvances('sent', 'sent')).toBe(false);
  });
});

describe('handleSentWebhookEvent', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('updates the earliest row by id when the provider message id is stored more than once', async () => {
    const rows: SmsRow[] = [
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        created_at: '2026-02-02T00:00:00.000Z',
        provider_message_id: 'msg-1',
        delivery_status: 'queued',
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        created_at: '2026-02-01T00:00:00.000Z',
        provider_message_id: 'msg-1',
        delivery_status: 'queued',
      },
    ];
    const admin = createAdmin(rows);

    await handleSentWebhookEvent(admin as never, deliveryBody('msg-1', 'DELIVERED'), 'wh_one');

    expect(admin.updates).toEqual([
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', delivery_status: 'delivered' },
    ]);
    expect(rows[0]?.delivery_status).toBe('queued');
    expect(rows[1]?.delivery_status).toBe('delivered');
  });

  it('keeps the lower id when two rows share a provider message id and a timestamp', async () => {
    const rows: SmsRow[] = [
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        created_at: '2026-02-01T00:00:00.000Z',
        provider_message_id: 'msg-tie',
        delivery_status: 'queued',
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        created_at: '2026-02-01T00:00:00.000Z',
        provider_message_id: 'msg-tie',
        delivery_status: 'queued',
      },
    ];
    const admin = createAdmin(rows);

    await handleSentWebhookEvent(admin as never, deliveryBody('msg-tie', 'SENT'), 'wh_tie');

    expect(admin.updates).toEqual([
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', delivery_status: 'sent' },
    ]);
  });

  it('processes a new webhook id and skips the same id on replay', async () => {
    const rows: SmsRow[] = [
      {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        created_at: '2026-03-01T00:00:00.000Z',
        provider_message_id: 'msg-2',
        delivery_status: 'queued',
      },
    ];
    const admin = createAdmin(rows);

    await handleSentWebhookEvent(admin as never, deliveryBody('msg-2', 'DELIVERED'), 'wh_new');
    await handleSentWebhookEvent(admin as never, deliveryBody('msg-2', 'FAILED'), 'wh_new');

    expect(admin.updates).toEqual([
      { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', delivery_status: 'delivered' },
    ]);
    expect(rows[0]?.delivery_status).toBe('delivered');
    expect(admin.releases).toEqual([]);
  });

  it('releases the webhook id when the status write fails so a retry can proceed', async () => {
    const rows: SmsRow[] = [
      {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        created_at: '2026-03-02T00:00:00.000Z',
        provider_message_id: 'msg-3',
        delivery_status: 'queued',
      },
    ];
    const admin = createAdmin(rows, { updateFailures: 1 });

    await expect(
      handleSentWebhookEvent(admin as never, deliveryBody('msg-3', 'DELIVERED'), 'wh_retry'),
    ).rejects.toThrow('update failed');
    expect(admin.releases).toEqual(['wh_retry']);
    expect(admin.updates).toEqual([]);

    await handleSentWebhookEvent(admin as never, deliveryBody('msg-3', 'DELIVERED'), 'wh_retry');
    expect(admin.updates).toEqual([
      { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', delivery_status: 'delivered' },
    ]);
  });

  it('does not move a delivered message back to sent', async () => {
    const rows: SmsRow[] = [
      {
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        created_at: '2026-04-01T00:00:00.000Z',
        provider_message_id: 'msg-order',
        delivery_status: 'queued',
      },
    ];
    const admin = createAdmin(rows);

    await handleSentWebhookEvent(
      admin as never,
      deliveryBody('msg-order', 'DELIVERED'),
      'wh_delivered',
    );
    await handleSentWebhookEvent(admin as never, deliveryBody('msg-order', 'SENT'), 'wh_sent_late');
    await handleSentWebhookEvent(
      admin as never,
      deliveryBody('msg-order', 'FAILED'),
      'wh_failed_late',
    );

    expect(admin.updates).toEqual([
      { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', delivery_status: 'delivered' },
    ]);
    expect(rows[0]?.delivery_status).toBe('delivered');
    expect(admin.releases).toEqual([]);
  });

  it('releases the claim when no SMS row matches so the same webhook id can retry', async () => {
    const rows: SmsRow[] = [];
    const admin = createAdmin(rows);

    await expect(
      handleSentWebhookEvent(admin as never, deliveryBody('msg-later', 'DELIVERED'), 'wh_missing'),
    ).rejects.toThrow('No SMS row for this provider message id.');
    expect(admin.updates).toEqual([]);
    expect(admin.releases).toEqual(['wh_missing']);

    rows.push({
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      created_at: '2026-04-02T00:00:00.000Z',
      provider_message_id: 'msg-later',
      delivery_status: 'queued',
    });

    await handleSentWebhookEvent(
      admin as never,
      deliveryBody('msg-later', 'DELIVERED'),
      'wh_missing',
    );
    expect(admin.updates).toEqual([
      { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', delivery_status: 'delivered' },
    ]);
    expect(rows[0]?.delivery_status).toBe('delivered');
  });
});
