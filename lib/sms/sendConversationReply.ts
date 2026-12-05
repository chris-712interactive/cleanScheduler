import type { SupabaseClient } from '@supabase/supabase-js';
import SentDm from '@sentdm/sentdm';
import type { MessageSendParams } from '@sentdm/sentdm/resources/messages';
import { refundTextPackSegments } from '@/lib/billing/textPacks';
import {
  assertCanSendSmsSegments,
  releaseReservedTextPackSegments,
  smsGateErrorMessage,
} from '@/lib/billing/smsCredits';
import type { Database } from '@/lib/supabase/database.types';
import { estimateSmsSegmentCount, truncateSmsBodyPreview } from '@/lib/sms/estimateSmsSegments';
import type { InboundSmsChannel } from '@/lib/sms/inboundSmsMatch';
import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';
import { isOutboundSuppressed, suppressedProviderResult } from '@/lib/outbound/suppression';
import { packSegmentsToRefund } from '@/lib/sms/sendTransactionalSms';
import {
  getSentDmClient,
  isSentDmConfigured,
  shouldUseSentDmSandbox,
} from '@/lib/sms/sentDmServer';
import type { MessagingChannel } from '@/lib/sms/sentMessagingChannels';
import { SMS_OPTED_OUT_MESSAGE, smsNumberIsOptedOut } from '@/lib/sms/smsOptOut';

const MAX_REPLY_LENGTH = 1600;

export async function sendConversationReply(params: {
  admin: SupabaseClient<Database>;
  tenantId: string;
  toPhone: string;
  body: string;
  channel?: InboundSmsChannel | null;
}): Promise<{ ok: true; segmentCount: number } | { ok: false; error: string; suppressed?: true }> {
  if (isOutboundSuppressed()) {
    return suppressedProviderResult('sentdm', 'messages.send');
  }
  if (!isSentDmConfigured()) {
    return { ok: false, error: 'sent.dm is not configured on this server.' };
  }

  const body = params.body.trim();
  if (!body) return { ok: false, error: 'Enter a message before sending.' };
  if (body.length > MAX_REPLY_LENGTH) {
    return { ok: false, error: 'That reply is too long to send as a text.' };
  }

  const to = normalizePhoneToE164(params.toPhone);
  if (!to) return { ok: false, error: 'Invalid phone number.' };

  if (await smsNumberIsOptedOut(params.admin, params.tenantId, to)) {
    return { ok: false, error: SMS_OPTED_OUT_MESSAGE };
  }

  const channel = replyChannel(params.channel);
  const segmentCount = estimateSmsSegmentCount(body);
  if (segmentCount < 1) return { ok: false, error: 'Enter a message before sending.' };

  let reservationId: string | null = null;
  let reservedPackSegments = 0;
  try {
    const reserved = await assertCanSendSmsSegments({
      admin: params.admin,
      tenantId: params.tenantId,
      segmentCount,
      meter: 'customer',
    });
    reservationId = reserved.reservationId;
    reservedPackSegments = reserved.fromPack;
  } catch (error) {
    return { ok: false, error: smsGateErrorMessage(error) ?? 'SMS limit reached.' };
  }

  const releasePack = async (refundPack: boolean) => {
    const id = reservationId;
    reservationId = null;
    await releaseReservedTextPackSegments({
      admin: params.admin,
      reservationId: id,
      refundPack,
    });
  };

  const sandbox = shouldUseSentDmSandbox();
  const fromNumber =
    channel === 'sms' ? await loadInboundNumber(params.admin, params.tenantId) : null;

  try {
    const client = getSentDmClient();
    const request = {
      to: [to],
      text: body,
      channel: [channel],
      sandbox,
      ...(fromNumber ? { channels: { sms: [{ from: [fromNumber] }] } } : {}),
    };
    const response = await client.messages.send(request as MessageSendParams);

    if (!response.success) {
      const errMsg = response.error?.message ?? response.error?.code ?? 'sent.dm send failed.';
      await releasePack(true);
      await logReply(params.admin, params.tenantId, to, body, segmentCount, channel, {
        status: 'failed',
        errorMessage: errMsg,
      });
      return { ok: false, error: errMsg };
    }

    const recipient = response.data?.recipients?.find((item) => item.message_id?.trim());
    const messageId = recipient?.message_id?.trim();
    if (!messageId) {
      await releasePack(true);
      return { ok: false, error: 'sent.dm returned no recipients.' };
    }

    const logged = await logReply(params.admin, params.tenantId, to, body, segmentCount, channel, {
      status: 'sent',
      providerMessageId: messageId,
    });
    if (!logged) {
      await releasePack(true);
      return { ok: false, error: 'sent.dm send succeeded but logging failed.' };
    }

    const packRefund = packSegmentsToRefund({
      channels: [channel],
      segmentPerChannel: segmentCount,
      reservedPackSegments,
      loggedChannels: new Set([channel]),
    });
    if (packRefund > 0) {
      await refundTextPackSegments(params.admin, params.tenantId, packRefund);
    }
    await releasePack(false);
    return { ok: true, segmentCount };
  } catch (error) {
    const msg =
      error instanceof SentDm.APIError
        ? error.message
        : error instanceof Error
          ? error.message
          : 'sent.dm send failed.';
    console.error('[sms] reply failed');
    await releasePack(true);
    await logReply(params.admin, params.tenantId, to, body, segmentCount, channel, {
      status: 'failed',
      errorMessage: msg,
    });
    return { ok: false, error: msg };
  }
}

function replyChannel(channel: InboundSmsChannel | null | undefined): MessagingChannel {
  if (channel === 'whatsapp' || channel === 'rcs') return channel;
  return 'sms';
}

async function loadInboundNumber(
  admin: SupabaseClient<Database>,
  tenantId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from('tenant_operational_settings')
    .select('sms_inbound_e164')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) return null;
  return data?.sms_inbound_e164 ?? null;
}

async function logReply(
  admin: SupabaseClient<Database>,
  tenantId: string,
  to: string,
  body: string,
  segmentCount: number,
  channel: MessagingChannel,
  result:
    { status: 'sent'; providerMessageId: string } | { status: 'failed'; errorMessage: string },
): Promise<boolean> {
  const { error } = await admin.from('tenant_sms_messages').insert({
    tenant_id: tenantId,
    to_phone_e164: to,
    body_preview: truncateSmsBodyPreview(body),
    segment_count: segmentCount,
    purpose: 'conversation_reply',
    status: result.status,
    channel,
    provider_message_id: result.status === 'sent' ? result.providerMessageId : null,
    delivery_status: result.status === 'sent' ? 'queued' : null,
    error_message: result.status === 'failed' ? result.errorMessage : null,
  });
  if (error) {
    console.error('[sms] reply log failed');
    return false;
  }
  return true;
}
