import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({
  serverEnv: { SENT_WEBHOOK_SECRET: 'whsec_dGVzdA==' },
}));

import {
  SENT_WEBHOOK_UNMATCHED_RETRY_WINDOW_MS,
  handleSentWebhookEvent,
  sentDeliveryStatusAdvances,
  sentWebhookUnmatchedIsRecent,
} from '@/lib/sms/handleSentWebhook';

type SmsRow = {
  id: string;
  created_at: string;
  provider_message_id: string;
  delivery_status: string | null;
};

function deliveryBody(
  messageId: string,
  status: string,
  envelopeTimestamp?: string | null,
): string {
  const event: {
    field: string;
    timestamp?: string;
    payload: { message_id: string; message_status: string };
  } = {
    field: 'message',
    payload: { message_id: messageId, message_status: status },
  };
  if (envelopeTimestamp !== null) {
    event.timestamp = envelopeTimestamp ?? new Date().toISOString();
  }
  return JSON.stringify(event);
}

function applyEvent(
  admin: ReturnType<typeof createAdmin>,
  body: string,
  webhookId: string,
  nowMs = Date.now(),
) {
  return handleSentWebhookEvent(admin as never, body, webhookId, nowMs);
}

function createAdmin(
  rows: SmsRow[],
  options?: {
    updateFailures?: number;
    forcedUpdateMisses?: number;
    staleReads?: { count: number; status: string | null };
  },
) {
  const seen = new Set<string>();
  const updates: { id: string; delivery_status: string }[] = [];
  const attempts: { id: string; expected: string | null }[] = [];
  const releases: string[] = [];
  let updateFailures = options?.updateFailures ?? 0;
  let forcedUpdateMisses = options?.forcedUpdateMisses ?? 0;
  let staleReads = options?.staleReads?.count ?? 0;
  const staleStatus = options?.staleReads?.status;

  const admin = {
    updates,
    attempts,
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
          const filters: [string, string][] = [];
          const orders: [string, boolean][] = [];
          const chain = {
            eq(column: string, value: string) {
              if (column !== 'provider_message_id' && column !== 'id') throw new Error(column);
              filters.push([column, value]);
              return chain;
            },
            order(column: string, options: { ascending: boolean }) {
              orders.push([column, options.ascending]);
              return chain;
            },
            limit(count: number) {
              const matched = rows
                .filter((row) =>
                  filters.every(([column, value]) =>
                    column === 'id' ? row.id === value : row.provider_message_id === value,
                  ),
                )
                .sort((left, right) => {
                  for (const [column, ascending] of orders) {
                    const leftValue = column === 'created_at' ? left.created_at : left.id;
                    const rightValue = column === 'created_at' ? right.created_at : right.id;
                    if (leftValue === rightValue) continue;
                    const compared = leftValue < rightValue ? -1 : 1;
                    return ascending ? compared : -compared;
                  }
                  return 0;
                })
                .slice(0, count)
                .map((row) => {
                  if (staleReads > 0) {
                    staleReads -= 1;
                    return { id: row.id, delivery_status: staleStatus ?? row.delivery_status };
                  }
                  return { id: row.id, delivery_status: row.delivery_status };
                });
              return Promise.resolve({ data: matched, error: null });
            },
          };
          return chain;
        },
        update(payload: { delivery_status: string }) {
          const filters: { id?: string; expected?: string | null } = {};
          const chain = {
            eq(column: string, value: string) {
              if (column === 'id') filters.id = value;
              else if (column === 'delivery_status') filters.expected = value;
              else throw new Error(`update filter ${column}`);
              return chain;
            },
            is(column: string, value: null) {
              if (column !== 'delivery_status' || value !== null) throw new Error(column);
              filters.expected = null;
              return chain;
            },
            select(columns: string) {
              if (columns !== 'id') throw new Error(columns);
              if (!filters.id || !('expected' in filters)) {
                throw new Error('update is missing a delivery_status predicate');
              }
              attempts.push({ id: filters.id, expected: filters.expected ?? null });
              if (updateFailures > 0) {
                updateFailures -= 1;
                return Promise.resolve({ data: null, error: { message: 'update failed' } });
              }
              if (forcedUpdateMisses > 0) {
                forcedUpdateMisses -= 1;
                return Promise.resolve({ data: [], error: null });
              }
              const row = rows.find((item) => item.id === filters.id);
              if (!row || row.delivery_status !== filters.expected) {
                return Promise.resolve({ data: [], error: null });
              }
              row.delivery_status = payload.delivery_status;
              updates.push({ id: filters.id, delivery_status: payload.delivery_status });
              return Promise.resolve({ data: [{ id: filters.id }], error: null });
            },
          };
          return chain;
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

describe('sentWebhookUnmatchedIsRecent', () => {
  it('ages the envelope timestamp and treats a missing or unparseable value as not recent', () => {
    const nowMs = 1_700_000_000_000;
    const recent = new Date(nowMs - SENT_WEBHOOK_UNMATCHED_RETRY_WINDOW_MS).toISOString();
    const old = new Date(nowMs - SENT_WEBHOOK_UNMATCHED_RETRY_WINDOW_MS - 1000).toISOString();
    expect(sentWebhookUnmatchedIsRecent(recent, nowMs)).toBe(true);
    expect(sentWebhookUnmatchedIsRecent(old, nowMs)).toBe(false);
    expect(sentWebhookUnmatchedIsRecent(undefined, nowMs)).toBe(false);
    expect(sentWebhookUnmatchedIsRecent('not-a-timestamp', nowMs)).toBe(false);
  });
});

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

    await applyEvent(admin, deliveryBody('msg-1', 'DELIVERED'), 'wh_one');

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

    await applyEvent(admin, deliveryBody('msg-tie', 'SENT'), 'wh_tie');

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

    await applyEvent(admin, deliveryBody('msg-2', 'DELIVERED'), 'wh_new');
    await applyEvent(admin, deliveryBody('msg-2', 'FAILED'), 'wh_new');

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

    await expect(applyEvent(admin, deliveryBody('msg-3', 'DELIVERED'), 'wh_retry')).rejects.toThrow(
      'update failed',
    );
    expect(admin.releases).toEqual(['wh_retry']);
    expect(admin.updates).toEqual([]);

    await applyEvent(admin, deliveryBody('msg-3', 'DELIVERED'), 'wh_retry');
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

    await applyEvent(admin, deliveryBody('msg-order', 'DELIVERED'), 'wh_delivered');
    await applyEvent(admin, deliveryBody('msg-order', 'SENT'), 'wh_sent_late');
    await applyEvent(admin, deliveryBody('msg-order', 'FAILED'), 'wh_failed_late');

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
      applyEvent(admin, deliveryBody('msg-later', 'DELIVERED'), 'wh_missing'),
    ).rejects.toThrow('No SMS row for this provider message id.');
    expect(admin.updates).toEqual([]);
    expect(admin.releases).toEqual(['wh_missing']);

    rows.push({
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      created_at: '2026-04-02T00:00:00.000Z',
      provider_message_id: 'msg-later',
      delivery_status: 'queued',
    });

    await applyEvent(admin, deliveryBody('msg-later', 'DELIVERED'), 'wh_missing');
    expect(admin.updates).toEqual([
      { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', delivery_status: 'delivered' },
    ]);
    expect(rows[0]?.delivery_status).toBe('delivered');
  });

  it('does not let a stale sent write overwrite a concurrent delivered write', async () => {
    const rows: SmsRow[] = [
      {
        id: '12121212-1212-4121-8121-121212121212',
        created_at: '2026-05-01T00:00:00.000Z',
        provider_message_id: 'msg-race',
        delivery_status: 'delivered',
      },
    ];
    const admin = createAdmin(rows, { staleReads: { count: 1, status: 'queued' } });

    await applyEvent(admin, deliveryBody('msg-race', 'SENT'), 'wh_race_sent');

    expect(admin.attempts).toEqual([
      { id: '12121212-1212-4121-8121-121212121212', expected: 'queued' },
    ]);
    expect(admin.updates).toEqual([]);
    expect(rows[0]?.delivery_status).toBe('delivered');
    expect(admin.releases).toEqual([]);
  });

  it('re-reads and retries once when the conditional update changes no row', async () => {
    const rows: SmsRow[] = [
      {
        id: '13131313-1313-4131-8131-131313131313',
        created_at: '2026-05-02T00:00:00.000Z',
        provider_message_id: 'msg-cas',
        delivery_status: 'queued',
      },
    ];
    const admin = createAdmin(rows, { forcedUpdateMisses: 1 });

    await applyEvent(admin, deliveryBody('msg-cas', 'DELIVERED'), 'wh_cas');

    expect(admin.attempts).toEqual([
      { id: '13131313-1313-4131-8131-131313131313', expected: 'queued' },
      { id: '13131313-1313-4131-8131-131313131313', expected: 'queued' },
    ]);
    expect(admin.updates).toEqual([
      { id: '13131313-1313-4131-8131-131313131313', delivery_status: 'delivered' },
    ]);
    expect(rows[0]?.delivery_status).toBe('delivered');
    expect(admin.releases).toEqual([]);
  });

  it('releases the claim for a recent envelope and keeps it when the envelope is old or missing', async () => {
    const nowMs = 1_700_000_000_000;
    const recent = new Date(nowMs).toISOString();
    const old = new Date(nowMs - SENT_WEBHOOK_UNMATCHED_RETRY_WINDOW_MS - 1000).toISOString();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const recentAdmin = createAdmin([]);
    await expect(
      applyEvent(recentAdmin, deliveryBody('msg-recent', 'DELIVERED', recent), 'wh_recent', nowMs),
    ).rejects.toThrow('No SMS row for this provider message id.');
    expect(recentAdmin.releases).toEqual(['wh_recent']);

    const oldAdmin = createAdmin([]);
    await applyEvent(oldAdmin, deliveryBody('msg-old', 'SENT', old), 'wh_old', nowMs);
    expect(oldAdmin.releases).toEqual([]);
    expect(oldAdmin.updates).toEqual([]);

    const missingAdmin = createAdmin([]);
    await applyEvent(missingAdmin, deliveryBody('msg-blank', 'SENT', null), 'wh_blank', nowMs);
    expect(missingAdmin.releases).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});
