import { createHmac } from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { keyBytes, secret } = vi.hoisted(() => {
  const keyBytes = Buffer.from('sent-webhook-unit-test-key');
  return { keyBytes, secret: `whsec_${keyBytes.toString('base64')}` };
});

const harness = vi.hoisted(() => ({
  adminCalls: 0,
  updateError: null as string | null,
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
                eq() {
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
            return {
              eq() {
                return {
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
              },
            };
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
  });
});
