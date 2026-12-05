import { createHmac } from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { keyBytes, secret } = vi.hoisted(() => {
  const keyBytes = Buffer.from('sent-webhook-unit-test-key');
  return { keyBytes, secret: `whsec_${keyBytes.toString('base64')}` };
});

const harness = vi.hoisted(() => ({
  adminCalls: 0,
  updateError: null as string | null,
  matchRow: true,
  deleted: [] as string[],
}));

vi.mock('@/lib/env', () => ({
  serverEnv: { SENT_WEBHOOK_SECRET: secret },
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => {
    harness.adminCalls += 1;
    return {
      rpc() {
        return Promise.resolve({ data: true, error: null });
      },
      from(table: string) {
        if (table === 'sent_webhook_events') {
          return {
            delete() {
              return {
                eq(_column: string, value: string) {
                  harness.deleted.push(value);
                  return Promise.resolve({ data: null, error: null });
                },
              };
            },
          };
        }
        if (table !== 'tenant_sms_messages') throw new Error(table);
        return {
          select() {
            const chain = {
              eq() {
                return chain;
              },
              order() {
                return chain;
              },
              limit() {
                if (!harness.matchRow) return Promise.resolve({ data: [], error: null });
                return Promise.resolve({
                  data: [
                    {
                      id: '11111111-1111-4111-8111-111111111111',
                      delivery_status: 'queued',
                    },
                  ],
                  error: null,
                });
              },
            };
            return chain;
          },
          update() {
            const chain = {
              eq() {
                return chain;
              },
              is() {
                return chain;
              },
              select() {
                if (harness.updateError) {
                  return Promise.resolve({
                    data: null,
                    error: { message: harness.updateError },
                  });
                }
                return Promise.resolve({
                  data: [{ id: '11111111-1111-4111-8111-111111111111' }],
                  error: null,
                });
              },
            };
            return chain;
          },
        };
      },
    };
  },
}));

import { POST } from '@/app/api/webhooks/sent/route';

const body = '{"field":"message","payload":{"message_id":"msg_1","message_status":"DELIVERED"}}';
const webhookId = 'msg_2KWPBgLlAfxdpx2AI54pPJ85f4W';
const databaseError =
  'duplicate key value violates unique constraint "tenant_sms_messages_provider_message_id_uidx"';

function sign(id: string, timestamp: string, rawBody: string): string {
  const signedContent = `${id}.${timestamp}.${rawBody}`;
  return `v1,${createHmac('sha256', keyBytes).update(signedContent).digest('base64')}`;
}

function signedRequest(rawBody: string, id: string): Request {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return new Request('https://dev.cleanscheduler.com/api/webhooks/sent', {
    method: 'POST',
    headers: {
      'webhook-id': id,
      'webhook-timestamp': timestamp,
      'webhook-signature': sign(id, timestamp, rawBody),
    },
    body: rawBody,
  });
}

describe('POST /api/webhooks/sent', () => {
  beforeEach(() => {
    harness.adminCalls = 0;
    harness.updateError = null;
    harness.matchRow = true;
    harness.deleted = [];
    vi.restoreAllMocks();
  });

  it('rejects a bad signature before opening the database', async () => {
    const response = await POST(
      new Request('https://dev.cleanscheduler.com/api/webhooks/sent', {
        method: 'POST',
        headers: {
          'webhook-id': webhookId,
          'webhook-timestamp': String(Math.floor(Date.now() / 1000)),
          'webhook-signature': 'v1,not-a-signature',
        },
        body,
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Invalid webhook signature.' });
    expect(harness.adminCalls).toBe(0);
  });

  it('returns a generic 500 and logs the database error', async () => {
    harness.updateError = databaseError;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await POST(signedRequest(body, webhookId));
    const payload = await response.json();

    expect(response.status).toBe(500);
    expect(payload).toEqual({ error: 'Webhook handler failed.' });
    expect(JSON.stringify(payload)).not.toContain('tenant_sms_messages');
    expect(JSON.stringify(payload)).not.toContain(databaseError);
    expect(
      errorSpy.mock.calls.some((args) => args.some((arg) => String(arg).includes(databaseError))),
    ).toBe(true);
    expect(JSON.stringify(payload)).not.toContain('No SMS row');
  });

  it('returns 500 and releases the claim when the envelope timestamp is recent', async () => {
    harness.matchRow = false;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const rawBody = JSON.stringify({
      field: 'message',
      timestamp: new Date().toISOString(),
      payload: { message_id: 'msg_1', message_status: 'DELIVERED' },
    });

    const response = await POST(signedRequest(rawBody, webhookId));
    const payload = await response.json();

    expect(response.status).toBe(500);
    expect(payload).toEqual({ error: 'Webhook handler failed.' });
    expect(JSON.stringify(payload)).not.toContain('No SMS row');
    expect(harness.deleted).toEqual([webhookId]);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('returns 200 and keeps the claim when the header is fresh and the envelope timestamp is old', async () => {
    harness.matchRow = false;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rawBody = JSON.stringify({
      field: 'message',
      timestamp: new Date(Date.now() - 16 * 60 * 1000).toISOString(),
      payload: { message_id: 'msg_1', message_status: 'DELIVERED' },
    });

    const request = signedRequest(rawBody, 'wh_old_envelope');
    expect(
      Math.abs(Date.now() / 1000 - Number(request.headers.get('webhook-timestamp'))),
    ).toBeLessThanOrEqual(300);

    const response = await POST(request);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({ ok: true });
    expect(harness.deleted).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});
