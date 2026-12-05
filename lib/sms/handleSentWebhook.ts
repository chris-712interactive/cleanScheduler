import type { SupabaseClient } from '@supabase/supabase-js';
import { serverEnv } from '@/lib/env';
import type { Database } from '@/lib/supabase/database.types';
import { applyInboundSmsWebhook, applySmsConsentWebhook } from '@/lib/sms/inboundSms';
import { verifySentWebhookSignature } from '@/lib/sms/verifySentWebhook';

export type SentWebhookDeliveryStatus = 'queued' | 'sent' | 'delivered' | 'failed' | 'read';

/**
 * Sent publishes this path: queued → sent → delivered → read.
 * `failed` replaces only `queued` or `sent`. `failed` and `read` are terminal.
 *
 * The envelope `timestamp` is the event time, and `payload.updated_at` is the
 * status time, but `tenant_sms_messages` does not store either. The signed
 * `webhook-timestamp` is when that HTTP delivery was made, so a retry of an
 * older status can look newer. Rank follows the published path instead of
 * those clocks. There is no migration for an event-time column.
 */
const deliveryProgress = ['queued', 'sent', 'delivered', 'read'] as const;

/**
 * How long an unmatched delivery may 500, measured from the envelope
 * `timestamp` (ISO 8601 event creation time:
 * https://docs.sent.dm/start/webhooks/event-types). The signed
 * `webhook-timestamp` header is per attempt, and signature verification
 * rejects it when it is more than 300 seconds off, so that header cannot age
 * a retry. Version 2 retries a non-2xx after 5 seconds, 5 minutes, 30 minutes,
 * and 2 hours (five attempts), then marks the event failed. If every delivery
 * keeps failing for an hour after the first event runs out of retries, Sent
 * turns the endpoint off.
 */
export const SENT_WEBHOOK_UNMATCHED_RETRY_WINDOW_MS = 15 * 60 * 1000;

export function sentWebhookUnmatchedIsRecent(
  envelopeTimestamp: string | undefined,
  nowMs: number,
): boolean {
  const raw = envelopeTimestamp?.trim();
  if (!raw) return false;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return false;
  const ageMs = nowMs - parsed;
  if (ageMs < 0) return true;
  return ageMs <= SENT_WEBHOOK_UNMATCHED_RETRY_WINDOW_MS;
}

export function sentDeliveryStatusAdvances(
  current: string | null | undefined,
  next: SentWebhookDeliveryStatus,
): boolean {
  if (current == null || current.trim() === '') return true;
  if (current === next) return false;
  if (next === 'failed') return current === 'queued' || current === 'sent';
  if (current === 'failed') return false;

  const currentIndex = deliveryProgress.indexOf(current as (typeof deliveryProgress)[number]);
  const nextIndex = deliveryProgress.indexOf(next as (typeof deliveryProgress)[number]);
  if (currentIndex === -1) return true;
  if (nextIndex === -1) return false;
  return nextIndex > currentIndex;
}

type SentWebhookPayload = {
  field?: string;
  sub_type?: string;
  /** ISO 8601 event creation time. Not the per-attempt webhook-timestamp header. */
  timestamp?: string;
  payload?: {
    message_id?: string;
    message_status?: string;
    status?: string;
  };
};

export function verifySentWebhookRequest(params: {
  rawBody: string;
  headers: Headers;
}): { ok: true } | { ok: false; status: number; error: string } {
  const secret = serverEnv.SENT_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return { ok: false, status: 501, error: 'SENT_WEBHOOK_SECRET is not configured.' };
  }

  const valid =
    verifySignedHeaderSet(params, secret, {
      id: 'webhook-id',
      timestamp: 'webhook-timestamp',
      signature: 'webhook-signature',
    }) ||
    verifySignedHeaderSet(params, secret, {
      id: 'x-webhook-id',
      timestamp: 'x-webhook-timestamp',
      signature: 'x-webhook-signature',
    });

  if (!valid) {
    return { ok: false, status: 401, error: 'Invalid webhook signature.' };
  }

  return { ok: true };
}

function verifySignedHeaderSet(
  params: { rawBody: string; headers: Headers },
  secret: string,
  names: { id: string; timestamp: string; signature: string },
): boolean {
  const webhookId = params.headers.get(names.id)?.trim();
  const timestamp = params.headers.get(names.timestamp)?.trim();
  const signature = params.headers.get(names.signature)?.trim();
  if (!webhookId || !timestamp || !signature) return false;
  return verifySentWebhookSignature({
    rawBody: params.rawBody,
    signature,
    webhookId,
    timestamp,
    secret,
  });
}

const sentWebhookHeaderSets = [
  { id: 'webhook-id', timestamp: 'webhook-timestamp', signature: 'webhook-signature' },
  { id: 'x-webhook-id', timestamp: 'x-webhook-timestamp', signature: 'x-webhook-signature' },
] as const;

/** Id and timestamp from the header set that verifies. Signature checks are unchanged. */
export function readVerifiedSentWebhook(params: {
  rawBody: string;
  headers: Headers;
}): { webhookId: string; timestamp: string } | null {
  const secret = serverEnv.SENT_WEBHOOK_SECRET?.trim();
  if (!secret) return null;

  for (const names of sentWebhookHeaderSets) {
    const webhookId = params.headers.get(names.id)?.trim();
    const timestamp = params.headers.get(names.timestamp)?.trim();
    const signature = params.headers.get(names.signature)?.trim();
    if (!webhookId || !timestamp || !signature) continue;
    if (
      verifySentWebhookSignature({
        rawBody: params.rawBody,
        signature,
        webhookId,
        timestamp,
        secret,
      })
    ) {
      return { webhookId, timestamp };
    }
  }

  return null;
}

/** Id from the header set that verifies. Signature checks themselves are unchanged. */
export function readVerifiedSentWebhookId(params: {
  rawBody: string;
  headers: Headers;
}): string | null {
  return readVerifiedSentWebhook(params)?.webhookId ?? null;
}

export async function handleSentWebhookEvent(
  admin: SupabaseClient<Database>,
  rawBody: string,
  webhookId: string,
  nowMs: number = Date.now(),
): Promise<void> {
  const id = webhookId.trim();
  if (!id) {
    throw new Error('Missing webhook id.');
  }

  const { data: claimed, error: claimError } = await admin.rpc('claim_sent_webhook', {
    p_webhook_id: id,
  });
  if (claimError) {
    throw new Error(claimError.message);
  }
  if (claimed !== true) {
    return;
  }

  try {
    await dispatchSentWebhook(admin, rawBody, id, nowMs);
  } catch (error) {
    const { error: releaseError } = await admin
      .from('sent_webhook_events')
      .delete()
      .eq('webhook_id', id);
    if (releaseError) {
      const message = error instanceof Error ? error.message : 'Webhook handler failed';
      throw new Error(`${message} (replay guard release failed: ${releaseError.message})`);
    }
    throw error;
  }
}

async function dispatchSentWebhook(
  admin: SupabaseClient<Database>,
  rawBody: string,
  webhookId: string,
  nowMs: number,
): Promise<void> {
  let event: { field?: unknown; event?: unknown; sub_type?: unknown };
  try {
    event = JSON.parse(rawBody) as { field?: unknown; event?: unknown; sub_type?: unknown };
  } catch {
    throw new Error('Invalid webhook JSON.');
  }

  const eventName = typeof event.event === 'string' ? event.event : '';
  const subType = typeof event.sub_type === 'string' ? event.sub_type : '';
  if (
    event.field === 'message' &&
    (eventName === 'message.received' || subType === 'message.received')
  ) {
    await applyInboundSmsWebhook(admin, rawBody);
    return;
  }
  if (
    event.field === 'contact' &&
    (eventName === 'contact.opt_out' || eventName === 'contact.opt_in')
  ) {
    await applySmsConsentWebhook(admin, rawBody);
    return;
  }

  await applySentDeliveryStatus(admin, rawBody, webhookId, nowMs);
}

async function applySentDeliveryStatus(
  admin: SupabaseClient<Database>,
  rawBody: string,
  webhookId: string,
  nowMs: number,
): Promise<void> {
  let event: SentWebhookPayload;
  try {
    event = JSON.parse(rawBody) as SentWebhookPayload;
  } catch {
    throw new Error('Invalid webhook JSON.');
  }

  if (event.field !== 'message') return;
  if (event.sub_type === 'message.received') return;

  const messageId = event.payload?.message_id?.trim();
  if (!messageId) return;

  const rawStatus = (event.payload?.message_status ?? event.payload?.status ?? '').trim();
  const deliveryStatus = mapSentMessageStatus(rawStatus);
  if (!deliveryStatus) return;

  const { data: matches, error: findError } = await admin
    .from('tenant_sms_messages')
    .select('id, delivery_status')
    .eq('provider_message_id', messageId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(1);

  if (findError) {
    throw new Error(findError.message);
  }

  const row = matches?.[0];
  if (!row) {
    if (sentWebhookUnmatchedIsRecent(event.timestamp, nowMs)) {
      throw new Error('No SMS row for this provider message id.');
    }
    console.warn(
      '[sent webhook] no SMS row for an older delivery event; keeping the replay claim',
      webhookId,
    );
    return;
  }

  await advanceDeliveryStatus(admin, row, deliveryStatus);
}

type SmsDeliveryRow = { id: string; delivery_status: string | null };

async function advanceDeliveryStatus(
  admin: SupabaseClient<Database>,
  row: SmsDeliveryRow,
  deliveryStatus: SentWebhookDeliveryStatus,
): Promise<void> {
  if (!sentDeliveryStatusAdvances(row.delivery_status, deliveryStatus)) return;

  if (await compareAndSetDeliveryStatus(admin, row, deliveryStatus)) return;

  const { data: latestRows, error: rereadError } = await admin
    .from('tenant_sms_messages')
    .select('id, delivery_status')
    .eq('id', row.id)
    .limit(1);
  if (rereadError) throw new Error(rereadError.message);

  const latest = latestRows?.[0];
  if (!latest || !sentDeliveryStatusAdvances(latest.delivery_status, deliveryStatus)) return;

  await compareAndSetDeliveryStatus(admin, latest, deliveryStatus);
}

async function compareAndSetDeliveryStatus(
  admin: SupabaseClient<Database>,
  row: SmsDeliveryRow,
  deliveryStatus: SentWebhookDeliveryStatus,
): Promise<boolean> {
  const expected = row.delivery_status;
  const base = admin
    .from('tenant_sms_messages')
    .update({ delivery_status: deliveryStatus })
    .eq('id', row.id);
  const filtered =
    expected == null ? base.is('delivery_status', null) : base.eq('delivery_status', expected);
  const { data: updated, error } = await filtered.select('id');
  if (error) throw new Error(error.message);
  return updated?.length === 1;
}

function mapSentMessageStatus(raw: string): SentWebhookDeliveryStatus | null {
  const normalized = raw.toUpperCase();
  switch (normalized) {
    case 'QUEUED':
      return 'queued';
    case 'ROUTED':
    case 'PROCESSED':
    case 'SENT':
      return 'sent';
    case 'DELIVERED':
      return 'delivered';
    case 'READ':
      return 'read';
    case 'FAILED':
      return 'failed';
    default:
      return null;
  }
}
