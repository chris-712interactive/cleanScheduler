import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { sendQuoteNotificationEmail } from '@/lib/tenant/quoteNotifications';
import { sendQuoteNotificationSms } from '@/lib/sms/quoteNotificationSms';
import { emitQuoteWebhookEvent } from '@/lib/integrations/emitQuoteWebhook';
import {
  claimQuoteChannelSend,
  markQuoteChannelUnknown,
  missingQuoteChannelLeaseMigration,
  settleQuoteChannelSend,
  type QuoteChannel,
} from '@/lib/tenant/quoteChannelSendLease';
import {
  channelSendTimeoutMs,
  releaseQuoteChannelLease,
  tryAcquireQuoteChannelLease,
} from '@/lib/tenant/quoteCreateIdempotency';

type Admin = SupabaseClient<Database>;

const CHANNELS: QuoteChannel[] = ['email', 'sms', 'webhook'];

export const QUOTE_RESEND_IN_FLIGHT_MESSAGE =
  'A send for this quote is already in progress. Wait a moment, then try Resend quote again.';

export const QUOTE_RESEND_FAILED_MESSAGE =
  'The quote could not be resent. Check the customer email and phone, then try again.';

export const QUOTE_RESEND_MISSING_LEASE_MESSAGE =
  'Quote resend needs migration 0128_quote_channel_send_lease applied.';

function resendProviderKey(channel: QuoteChannel, quoteId: string, attemptId: string): string {
  return `quote-${channel}-${quoteId}-r${attemptId}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 255);
}

async function quoteHasLiveChannelLease(
  admin: Admin,
  tenantId: string,
  quoteId: string,
  nowMs: number,
): Promise<boolean> {
  const { data: requests, error: requestError } = await admin
    .from('tenant_quote_create_requests')
    .select('idempotency_key')
    .eq('tenant_id', tenantId)
    .eq('quote_id', quoteId);
  if (requestError || !requests || requests.length === 0) return false;

  const keys = requests
    .map((row) => row.idempotency_key)
    .filter((key): key is string => typeof key === 'string' && key.length > 0);
  if (keys.length === 0) return false;

  const { data: leases, error: leaseError } = await admin
    .from('tenant_quote_channel_sends')
    .select('state, lease_expires_at, idempotency_key, channel')
    .eq('tenant_id', tenantId)
    .in('idempotency_key', keys);
  if (leaseError || !leases) return false;

  return leases.some((row) => {
    if (row.state !== 'sending' && row.state !== 'unknown') return false;
    const expires = Date.parse(row.lease_expires_at);
    return Number.isFinite(expires) && expires > nowMs;
  });
}

async function deliverChannel(input: {
  admin: Admin;
  tenantId: string;
  quoteId: string;
  quoteTitle: string;
  customerId: string;
  idempotencyKey: string;
  ownerToken: string;
  channel: QuoteChannel;
  providerKey: string;
}): Promise<'ok' | 'failed' | 'in_flight' | 'missing_lease'> {
  if (!tryAcquireQuoteChannelLease(input.idempotencyKey, input.channel)) {
    return 'in_flight';
  }
  try {
    const lease = await claimQuoteChannelSend({
      admin: input.admin,
      tenantId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
      channel: input.channel,
      ownerToken: input.ownerToken,
      quoteId: input.quoteId,
      nowMs: Date.now(),
      providerKey: input.providerKey,
    });
    if (!lease.ok) {
      return lease.missingMigration ? 'missing_lease' : 'failed';
    }
    if (!lease.claimed) {
      if (lease.state === 'ok') return 'ok';
      if (lease.state === 'sending' || lease.state === 'unknown') return 'in_flight';
      return 'failed';
    }

    const notifyInput = {
      tenantId: input.tenantId,
      quoteId: input.quoteId,
      quoteTitle: input.quoteTitle,
      customerId: input.customerId,
    };
    const run = async (): Promise<{ ok: boolean }> => {
      if (input.channel === 'email') {
        return sendQuoteNotificationEmail(input.admin, 'quote_sent', {
          ...notifyInput,
          idempotencyKey: lease.providerKey,
        });
      }
      if (input.channel === 'sms') {
        return sendQuoteNotificationSms(input.admin, 'quote_sent', {
          ...notifyInput,
          idempotencyKey: lease.providerKey,
        });
      }
      return emitQuoteWebhookEvent(input.admin, 'quote.sent', {
        ...notifyInput,
        status: 'sent',
        eventId: lease.providerKey,
      });
    };

    const signal = AbortSignal.timeout(channelSendTimeoutMs());
    const provider = run();
    const timeout = new Promise<'timeout'>((resolve) => {
      if (signal.aborted) {
        resolve('timeout');
        return;
      }
      signal.addEventListener('abort', () => resolve('timeout'), { once: true });
    });
    const winner = await Promise.race([
      provider.then(
        (result) => (result.ok ? ('ok' as const) : ('failed' as const)),
        () => 'failed' as const,
      ),
      timeout,
    ]);
    const leaseInput = {
      admin: input.admin,
      tenantId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
      channel: input.channel,
      ownerToken: input.ownerToken,
    };
    if (winner === 'timeout') {
      await markQuoteChannelUnknown(leaseInput);
      void provider.then(
        async (result) => {
          await settleQuoteChannelSend({
            ...leaseInput,
            state: result.ok ? 'ok' : 'failed',
            nowMs: Date.now(),
          });
        },
        async () => {
          await settleQuoteChannelSend({
            ...leaseInput,
            state: 'failed',
            nowMs: Date.now(),
          });
        },
      );
      return 'in_flight';
    }
    await settleQuoteChannelSend({
      ...leaseInput,
      state: winner,
      nowMs: Date.now(),
    });
    return winner;
  } finally {
    releaseQuoteChannelLease(input.idempotencyKey, input.channel);
  }
}

/**
 * Resend a pending quote through email, SMS, and webhook.
 * Does not change status or version_number. Tenant id comes from the caller membership.
 */
export async function resendQuoteDelivery(
  admin: Admin,
  input: {
    tenantId: string;
    quoteId: string;
    quoteTitle: string;
    customerId: string;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const nowMs = Date.now();
  if (await quoteHasLiveChannelLease(admin, input.tenantId, input.quoteId, nowMs)) {
    return { ok: false, error: QUOTE_RESEND_IN_FLIGHT_MESSAGE };
  }
  const idempotencyKey = crypto.randomUUID();
  const ownerToken = crypto.randomUUID();
  const attemptId = idempotencyKey.replace(/-/g, '').slice(0, 12);

  const inserted = await admin.from('tenant_quote_create_requests').insert({
    tenant_id: input.tenantId,
    idempotency_key: idempotencyKey,
    quote_id: input.quoteId,
    follow_ups: { email: 'pending', sms: 'pending', webhook: 'pending', resend: true },
  });
  if (inserted.error) {
    if (missingQuoteChannelLeaseMigration(inserted.error)) {
      return { ok: false, error: QUOTE_RESEND_MISSING_LEASE_MESSAGE };
    }
    const message = (inserted.error.message ?? '').toLowerCase();
    if (message.includes('tenant_quote_create_requests') && message.includes('does not exist')) {
      return {
        ok: false,
        error: 'Quote resend needs migration 0127_quote_create_idempotency applied.',
      };
    }
    return { ok: false, error: QUOTE_RESEND_FAILED_MESSAGE };
  }

  const results: Array<'ok' | 'failed' | 'in_flight' | 'missing_lease'> = [];
  for (const channel of CHANNELS) {
    results.push(
      await deliverChannel({
        admin,
        tenantId: input.tenantId,
        quoteId: input.quoteId,
        quoteTitle: input.quoteTitle,
        customerId: input.customerId,
        idempotencyKey,
        ownerToken,
        channel,
        providerKey: resendProviderKey(channel, input.quoteId, attemptId),
      }),
    );
  }

  if (results.includes('missing_lease')) {
    return { ok: false, error: QUOTE_RESEND_MISSING_LEASE_MESSAGE };
  }
  if (results.includes('in_flight')) {
    return { ok: false, error: QUOTE_RESEND_IN_FLIGHT_MESSAGE };
  }
  if (results.some((result) => result !== 'ok')) {
    return { ok: false, error: QUOTE_RESEND_FAILED_MESSAGE };
  }
  return { ok: true };
}
