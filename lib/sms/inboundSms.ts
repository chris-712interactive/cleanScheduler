import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { truncateSmsBodyPreview } from '@/lib/sms/estimateSmsSegments';
import {
  matchSmsInbound,
  nextSmsCustomerLink,
  parseSentConsentEvent,
  parseSentInboundMessage,
  phoneLookupVariants,
  type SmsCustomerLinkSource,
  type SmsCustomerPhone,
  type SmsInboundNumber,
} from '@/lib/sms/inboundSmsMatch';
import { classifySmsKeyword, consentEventReplaces } from '@/lib/sms/smsKeywords';

type Admin = SupabaseClient<Database>;

export async function applyInboundSmsWebhook(admin: Admin, rawBody: string): Promise<void> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody) as unknown;
  } catch {
    throw new Error('Invalid webhook JSON.');
  }

  const inbound = parseSentInboundMessage(parsedJson);
  if (!inbound) {
    console.warn('[sent webhook] inbound event could not be stored');
    return;
  }

  const numbers = await loadInboundNumbers(admin, inbound.tenantNumber);
  const customers = await loadCustomerPhones(admin, numbers, inbound.contactPhone);
  const match = matchSmsInbound({
    contactPhone: inbound.contactPhone,
    tenantNumber: inbound.tenantNumber,
    inboundNumbers: numbers,
    customers,
  });

  if (match.status === 'no_tenant') {
    console.warn('[sent webhook] inbound message did not match a workspace number');
    return;
  }

  const conversationId = await ensureConversation(admin, match);
  const keyword = classifySmsKeyword(inbound.text);
  await insertInboundMessage(admin, {
    tenantId: match.tenantId,
    conversationId,
    body: inbound.text,
    providerMessageId: inbound.messageId,
    channel: inbound.channel,
    keyword,
    occurredAt: inbound.occurredAt,
  });

  await refreshConversation(admin, conversationId, match);

  if (keyword === 'opt_out' || keyword === 'opt_in') {
    await writeSmsConsent(admin, {
      tenantId: match.tenantId,
      phoneE164: match.contactPhone,
      optedOut: keyword === 'opt_out',
      eventAt: inbound.envelopeTimestamp ?? inbound.occurredAt,
      source: 'inbound_keyword',
    });
  }
}

export async function applySmsConsentWebhook(admin: Admin, rawBody: string): Promise<void> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody) as unknown;
  } catch {
    throw new Error('Invalid webhook JSON.');
  }

  const consent = parseSentConsentEvent(parsedJson);
  if (!consent || !consent.tenantNumber) {
    console.warn('[sent webhook] consent event had no workspace number');
    return;
  }

  const numbers = await loadInboundNumbers(admin, consent.tenantNumber);
  const match = matchSmsInbound({
    contactPhone: consent.contactPhone,
    tenantNumber: consent.tenantNumber,
    inboundNumbers: numbers,
    customers: [],
  });
  if (match.status === 'no_tenant') {
    console.warn('[sent webhook] consent event did not match a workspace number');
    return;
  }

  await writeSmsConsent(admin, {
    tenantId: match.tenantId,
    phoneE164: match.contactPhone,
    optedOut: consent.optedOut,
    eventAt: consent.envelopeTimestamp,
    source: 'contact_event',
  });
}

async function loadInboundNumbers(admin: Admin, tenantNumber: string): Promise<SmsInboundNumber[]> {
  const { data, error } = await admin
    .from('tenant_operational_settings')
    .select('tenant_id, sms_inbound_e164')
    .eq('sms_inbound_e164', tenantNumber)
    .limit(2);

  if (error) throw new Error(error.message);
  return (data ?? []).flatMap((row) =>
    row.sms_inbound_e164 ? [{ tenantId: row.tenant_id, phoneE164: row.sms_inbound_e164 }] : [],
  );
}

async function loadCustomerPhones(
  admin: Admin,
  numbers: readonly SmsInboundNumber[],
  contactPhone: string,
): Promise<SmsCustomerPhone[]> {
  if (numbers.length !== 1) return [];
  const tenantId = numbers[0]!.tenantId;
  const { data, error } = await admin
    .from('customers')
    .select('id, tenant_id, customer_identities!inner(phone)')
    .eq('tenant_id', tenantId)
    .in('customer_identities.phone', phoneLookupVariants(contactPhone));

  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const identity = row.customer_identities as
      { phone: string | null } | { phone: string | null }[];
    const phone = Array.isArray(identity) ? identity[0]?.phone : identity?.phone;
    return { tenantId: row.tenant_id, customerId: row.id, phone: phone ?? null };
  });
}

async function ensureConversation(
  admin: Admin,
  match: Exclude<ReturnType<typeof matchSmsInbound>, { status: 'no_tenant' }>,
): Promise<string> {
  const { data: existing, error: findError } = await admin
    .from('tenant_sms_conversations')
    .select('id')
    .eq('tenant_id', match.tenantId)
    .eq('tenant_number_e164', match.tenantNumber)
    .eq('contact_phone_e164', match.contactPhone)
    .maybeSingle();
  if (findError) throw new Error(findError.message);
  if (existing) return existing.id;

  const initialLink = nextSmsCustomerLink({
    match,
    currentCustomerId: null,
    currentLink: null,
  });
  const { data: created, error: insertError } = await admin
    .from('tenant_sms_conversations')
    .insert({
      tenant_id: match.tenantId,
      customer_id: initialLink.customerId,
      customer_link: initialLink.link,
      contact_phone_e164: match.contactPhone,
      tenant_number_e164: match.tenantNumber,
      unmatched: initialLink.unmatched,
      last_message_preview: '',
      unread_count: 0,
    })
    .select('id')
    .maybeSingle();

  if (insertError?.code === '23505') {
    const { data: raced, error: racedError } = await admin
      .from('tenant_sms_conversations')
      .select('id')
      .eq('tenant_id', match.tenantId)
      .eq('tenant_number_e164', match.tenantNumber)
      .eq('contact_phone_e164', match.contactPhone)
      .maybeSingle();
    if (racedError || !raced)
      throw new Error(racedError?.message ?? 'Conversation was not stored.');
    return raced.id;
  }
  if (insertError || !created) {
    throw new Error(insertError?.message ?? 'Conversation was not stored.');
  }
  return created.id;
}

async function insertInboundMessage(
  admin: Admin,
  input: {
    tenantId: string;
    conversationId: string;
    body: string;
    providerMessageId: string;
    channel: 'sms' | 'mms' | 'whatsapp' | 'rcs';
    keyword: ReturnType<typeof classifySmsKeyword>;
    occurredAt: string;
  },
): Promise<void> {
  const { error } = await admin.from('tenant_sms_conversation_messages').insert({
    tenant_id: input.tenantId,
    conversation_id: input.conversationId,
    direction: 'inbound',
    body: input.body,
    provider_message_id: input.providerMessageId,
    channel: input.channel,
    keyword_action: input.keyword,
    occurred_at: input.occurredAt,
  });

  if (error?.code === '23505') return;
  if (error) throw new Error(error.message);
}

async function refreshConversation(
  admin: Admin,
  conversationId: string,
  match: Exclude<ReturnType<typeof matchSmsInbound>, { status: 'no_tenant' }>,
): Promise<void> {
  const [{ count, error: countError }, latest] = await Promise.all([
    admin
      .from('tenant_sms_conversation_messages')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId)
      .eq('tenant_id', match.tenantId)
      .eq('direction', 'inbound')
      .is('read_at', null),
    admin
      .from('tenant_sms_conversation_messages')
      .select('body, occurred_at')
      .eq('conversation_id', conversationId)
      .eq('tenant_id', match.tenantId)
      .order('occurred_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (countError) throw new Error(countError.message);
  if (latest.error) throw new Error(latest.error.message);

  const { data: current, error: currentError } = await admin
    .from('tenant_sms_conversations')
    .select('customer_id, customer_link')
    .eq('id', conversationId)
    .eq('tenant_id', match.tenantId)
    .maybeSingle();
  if (currentError) throw new Error(currentError.message);

  const link = nextSmsCustomerLink({
    match,
    currentCustomerId: current?.customer_id ?? null,
    currentLink: normalizeCustomerLink(current?.customer_link),
  });
  const { error } = await admin
    .from('tenant_sms_conversations')
    .update({
      unread_count: count ?? 0,
      last_message_at: latest.data?.occurred_at ?? new Date().toISOString(),
      last_message_preview: truncateSmsBodyPreview(latest.data?.body ?? ''),
      customer_id: link.customerId,
      customer_link: link.link,
      unmatched: link.unmatched,
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversationId)
    .eq('tenant_id', match.tenantId);

  if (error) throw new Error(error.message);
}

function normalizeCustomerLink(value: string | null | undefined): SmsCustomerLinkSource | null {
  if (value === 'match' || value === 'staff') return value;
  return null;
}

export async function writeSmsConsent(
  admin: Admin,
  input: {
    tenantId: string;
    phoneE164: string;
    optedOut: boolean;
    eventAt: string;
    source: 'inbound_keyword' | 'contact_event';
  },
): Promise<void> {
  const { data: current, error: readError } = await admin
    .from('tenant_sms_opt_outs')
    .select('event_at')
    .eq('tenant_id', input.tenantId)
    .eq('phone_e164', input.phoneE164)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!consentEventReplaces(current?.event_at, input.eventAt)) return;

  const row = {
    tenant_id: input.tenantId,
    phone_e164: input.phoneE164,
    opted_out: input.optedOut,
    event_at: input.eventAt,
    source: input.source,
    updated_at: new Date().toISOString(),
  };

  if (!current) {
    const { error } = await admin.from('tenant_sms_opt_outs').insert(row);
    if (error?.code === '23505') return;
    if (error) throw new Error(error.message);
    return;
  }

  const { error } = await admin
    .from('tenant_sms_opt_outs')
    .update({
      opted_out: input.optedOut,
      event_at: input.eventAt,
      source: input.source,
      updated_at: row.updated_at,
    })
    .eq('tenant_id', input.tenantId)
    .eq('phone_e164', input.phoneE164)
    .eq('event_at', current.event_at);
  if (error) throw new Error(error.message);
}
