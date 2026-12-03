import { createHmac } from 'crypto';
import { describe, expect, it, vi } from 'vitest';

const { keyBytes, secret } = vi.hoisted(() => {
  const keyBytes = Buffer.from('sent-webhook-unit-test-key');
  return { keyBytes, secret: `whsec_${keyBytes.toString('base64')}` };
});

vi.mock('@/lib/env', () => ({
  serverEnv: { SENT_WEBHOOK_SECRET: secret },
}));

import { verifySentWebhookRequest } from '@/lib/sms/handleSentWebhook';
import { verifySentWebhookSignature } from '@/lib/sms/verifySentWebhook';

const body = '{"field":"message","payload":{"message_id":"msg_1","message_status":"DELIVERED"}}';
const webhookId = 'msg_2KWPBgLlAfxdpx2AI54pPJ85f4W';

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function sign(id: string, timestamp: string, rawBody: string): string {
  const signedContent = `${id}.${timestamp}.${rawBody}`;
  return `v1,${createHmac('sha256', keyBytes).update(signedContent).digest('base64')}`;
}

function headers(entries: Record<string, string>): Headers {
  return new Headers(entries);
}

describe('verifySentWebhookSignature', () => {
  it('accepts a valid v1 signature', () => {
    const timestamp = String(nowSeconds());
    const signature = sign(webhookId, timestamp, body);
    expect(
      verifySentWebhookSignature({
        rawBody: body,
        signature,
        webhookId,
        timestamp,
        secret,
      }),
    ).toBe(true);
  });

  it('accepts a valid v2 signature', () => {
    const timestamp = String(nowSeconds());
    const signature = sign(webhookId, timestamp, body);
    expect(
      verifySentWebhookSignature({
        rawBody: body,
        signature,
        webhookId,
        timestamp,
        secret,
      }),
    ).toBe(true);
  });

  it('accepts a v2 header when one of several signatures matches', () => {
    const timestamp = String(nowSeconds());
    const signature = sign(webhookId, timestamp, body);
    const other = `v1,${Buffer.from('not-the-signature').toString('base64')}`;
    expect(
      verifySentWebhookSignature({
        rawBody: body,
        signature: `${other} ${signature}`,
        webhookId,
        timestamp,
        secret,
      }),
    ).toBe(true);
  });

  it('rejects a stale timestamp', () => {
    const timestamp = String(nowSeconds() - 301);
    expect(
      verifySentWebhookSignature({
        rawBody: body,
        signature: sign(webhookId, timestamp, body),
        webhookId,
        timestamp,
        secret,
      }),
    ).toBe(false);
  });
});

describe('verifySentWebhookRequest', () => {
  it('accepts v1 headers', () => {
    const timestamp = String(nowSeconds());
    const result = verifySentWebhookRequest({
      rawBody: body,
      headers: headers({
        'x-webhook-id': webhookId,
        'x-webhook-timestamp': timestamp,
        'x-webhook-signature': sign(webhookId, timestamp, body),
      }),
    });
    expect(result).toEqual({ ok: true });
  });

  it('accepts v2 headers', () => {
    const timestamp = String(nowSeconds());
    const result = verifySentWebhookRequest({
      rawBody: body,
      headers: headers({
        'webhook-id': webhookId,
        'webhook-timestamp': timestamp,
        'webhook-signature': sign(webhookId, timestamp, body),
      }),
    });
    expect(result).toEqual({ ok: true });
  });

  it('accepts a v2 header with multiple signatures when one matches', () => {
    const timestamp = String(nowSeconds());
    const signature = sign(webhookId, timestamp, body);
    const other = `v1,${Buffer.from('rotated-secret-signature').toString('base64')}`;
    const result = verifySentWebhookRequest({
      rawBody: body,
      headers: headers({
        'webhook-id': webhookId,
        'webhook-timestamp': timestamp,
        'webhook-signature': `${other} ${signature} v1,${'a'.repeat(8)}`,
      }),
    });
    expect(result).toEqual({ ok: true });
  });

  it('returns 401 for a bad v2 signature', () => {
    const timestamp = String(nowSeconds());
    const result = verifySentWebhookRequest({
      rawBody: body,
      headers: headers({
        'webhook-id': webhookId,
        'webhook-timestamp': timestamp,
        'webhook-signature': `v1,${Buffer.from('wrong-signature-value').toString('base64')}`,
      }),
    });
    expect(result).toEqual({ ok: false, status: 401, error: 'Invalid webhook signature.' });
  });

  it('rejects a stale v2 timestamp', () => {
    const timestamp = String(nowSeconds() - 301);
    const result = verifySentWebhookRequest({
      rawBody: body,
      headers: headers({
        'webhook-id': webhookId,
        'webhook-timestamp': timestamp,
        'webhook-signature': sign(webhookId, timestamp, body),
      }),
    });
    expect(result).toEqual({ ok: false, status: 401, error: 'Invalid webhook signature.' });
  });

  it('returns 401 when signature headers are missing', () => {
    const result = verifySentWebhookRequest({
      rawBody: body,
      headers: headers({}),
    });
    expect(result).toEqual({ ok: false, status: 401, error: 'Invalid webhook signature.' });
  });
});
