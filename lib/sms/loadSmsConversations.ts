import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { formatDateTimeInTimeZone } from '@/lib/datetime/formatInTimeZone';
import type { InboundSmsChannel } from '@/lib/sms/inboundSmsMatch';

type Admin = SupabaseClient<Database>;

export type SmsConversationListItem = {
  id: string;
  title: string;
  preview: string;
  unreadCount: number;
  unmatched: boolean;
  href: string;
};

export type SmsThreadEntry = {
  id: string;
  direction: 'inbound' | 'outbound';
  body: string;
  atLabel: string;
  statusLabel: string;
};

export type SmsThread = {
  id: string;
  title: string;
  customerId: string | null;
  contactPhone: string;
  channel: InboundSmsChannel;
  unmatched: boolean;
  entries: SmsThreadEntry[];
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseSmsConversationId(raw: string | undefined): string | null {
  const value = raw?.trim() ?? '';
  return UUID_RE.test(value) ? value : null;
}

export async function loadSmsConversationPage(
  admin: Admin,
  tenantId: string,
  conversationId: string | null,
): Promise<{
  inboundNumber: string | null;
  timeZone: string;
  conversations: SmsConversationListItem[];
  thread: SmsThread | null;
}> {
  const [{ data: settings }, { data: tenant }] = await Promise.all([
    admin
      .from('tenant_operational_settings')
      .select('sms_inbound_e164')
      .eq('tenant_id', tenantId)
      .maybeSingle(),
    admin.from('tenants').select('timezone').eq('id', tenantId).maybeSingle(),
  ]);

  const timeZone = tenant?.timezone ?? 'America/New_York';
  const { data: rows, error } = await admin
    .from('tenant_sms_conversations')
    .select(
      'id, customer_id, contact_phone_e164, unmatched, last_message_at, last_message_preview, unread_count',
    )
    .eq('tenant_id', tenantId)
    .order('last_message_at', { ascending: false })
    .limit(100);

  if (error) throw new Error('Could not load text conversations.');

  const names = await loadCustomerNames(
    admin,
    tenantId,
    (rows ?? []).map((row) => row.customer_id),
  );

  const conversations: SmsConversationListItem[] = (rows ?? []).map((row) => ({
    id: row.id,
    title: names.get(row.customer_id ?? '') ?? 'Unknown sender',
    preview: row.last_message_preview || row.contact_phone_e164,
    unreadCount: row.unread_count,
    unmatched: row.unmatched,
    href: `/messages/texts?conversation=${row.id}`,
  }));

  const selectedId =
    conversationId && conversations.some((item) => item.id === conversationId)
      ? conversationId
      : (conversations[0]?.id ?? null);

  const thread = selectedId ? await loadThread(admin, tenantId, selectedId, timeZone, names) : null;

  return {
    inboundNumber: settings?.sms_inbound_e164 ?? null,
    timeZone,
    conversations,
    thread,
  };
}

export async function markSmsConversationRead(
  admin: Admin,
  tenantId: string,
  conversationId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const { error: readError } = await admin
    .from('tenant_sms_conversation_messages')
    .update({ read_at: now })
    .eq('tenant_id', tenantId)
    .eq('conversation_id', conversationId)
    .eq('direction', 'inbound')
    .is('read_at', null);
  if (readError) return;

  await admin
    .from('tenant_sms_conversations')
    .update({ unread_count: 0, updated_at: now })
    .eq('id', conversationId)
    .eq('tenant_id', tenantId);
}

async function loadThread(
  admin: Admin,
  tenantId: string,
  conversationId: string,
  timeZone: string,
  names: Map<string, string>,
): Promise<SmsThread | null> {
  const { data: conversation, error } = await admin
    .from('tenant_sms_conversations')
    .select('id, customer_id, contact_phone_e164, unmatched')
    .eq('id', conversationId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error || !conversation) return null;

  const [{ data: inbound }, { data: outbound }] = await Promise.all([
    admin
      .from('tenant_sms_conversation_messages')
      .select('id, body, channel, occurred_at')
      .eq('tenant_id', tenantId)
      .eq('conversation_id', conversationId)
      .order('occurred_at', { ascending: true })
      .limit(200),
    admin
      .from('tenant_sms_messages')
      .select('id, body_preview, status, delivery_status, created_at')
      .eq('tenant_id', tenantId)
      .eq('to_phone_e164', conversation.contact_phone_e164)
      .order('created_at', { ascending: true })
      .limit(200),
  ]);

  const entries: SmsThreadEntry[] = [
    ...(inbound ?? []).map((row) => ({
      id: row.id,
      direction: 'inbound' as const,
      body: row.body,
      at: row.occurred_at,
      statusLabel: 'Received',
    })),
    ...(outbound ?? []).map((row) => ({
      id: row.id,
      direction: 'outbound' as const,
      body: row.body_preview,
      at: row.created_at,
      statusLabel: outboundStatusLabel(row.status, row.delivery_status),
    })),
  ]
    .sort((left, right) => left.at.localeCompare(right.at))
    .map((row) => ({
      id: row.id,
      direction: row.direction,
      body: row.body,
      atLabel: formatDateTimeInTimeZone(row.at, timeZone, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
      statusLabel: row.statusLabel,
    }));

  const latestInbound = [...(inbound ?? [])].reverse()[0];
  const channel = normalizeChannel(latestInbound?.channel);

  return {
    id: conversation.id,
    title: names.get(conversation.customer_id ?? '') ?? 'Unknown sender',
    customerId: conversation.customer_id,
    contactPhone: conversation.contact_phone_e164,
    channel,
    unmatched: conversation.unmatched,
    entries,
  };
}

function outboundStatusLabel(status: string, delivery: string | null): string {
  if (status === 'failed') return 'Not sent';
  switch (delivery) {
    case 'queued':
      return 'Queued';
    case 'sent':
      return 'Sent';
    case 'delivered':
      return 'Delivered';
    case 'read':
      return 'Read';
    case 'failed':
      return 'Failed';
    default:
      return 'Sent';
  }
}

function normalizeChannel(value: string | null | undefined): InboundSmsChannel {
  if (value === 'mms' || value === 'whatsapp' || value === 'rcs' || value === 'sms') return value;
  return 'sms';
}

async function loadCustomerNames(
  admin: Admin,
  tenantId: string,
  customerIds: (string | null)[],
): Promise<Map<string, string>> {
  const ids = [...new Set(customerIds.filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (ids.length === 0) return names;

  const { data } = await admin
    .from('customers')
    .select('id, customer_identities(full_name, first_name, last_name)')
    .eq('tenant_id', tenantId)
    .in('id', ids);

  for (const row of data ?? []) {
    const identity = row.customer_identities as
      | { full_name: string | null; first_name: string | null; last_name: string | null }
      | { full_name: string | null; first_name: string | null; last_name: string | null }[]
      | null;
    const person = Array.isArray(identity) ? identity[0] : identity;
    const full = person?.full_name?.trim();
    const built = [person?.first_name, person?.last_name].filter(Boolean).join(' ').trim();
    names.set(row.id, full || built || 'Customer');
  }
  return names;
}
