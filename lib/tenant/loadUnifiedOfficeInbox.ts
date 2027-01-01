import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  customerHasAnyNameParts,
  formatCustomerDisplayName,
} from '@/lib/tenant/customerIdentityName';
import {
  loadTenantSupportInbox,
  type SupportInboxFilter,
  type TenantSupportInboxRow,
} from '@/lib/tenant/loadTenantSupportInbox';
import {
  compareInboxActivity,
  type OfficeMessageChannel,
} from '@/lib/tenant/officeMessageDelivery';

type Admin = SupabaseClient<Database>;

export type UnifiedOfficeInboxRow = {
  id: string;
  channel: OfficeMessageChannel;
  subject: string;
  status: string;
  customerId: string | null;
  customerName: string;
  lastMessageBody: string | null;
  lastMessageAt: string;
  awaitingReply: boolean;
  href: string;
};

function customerLabel(
  identity: {
    first_name: string | null;
    last_name: string | null;
    full_name: string | null;
  } | null,
): string {
  if (!identity || !customerHasAnyNameParts(identity)) return 'Customer';
  const name = formatCustomerDisplayName(identity);
  return name === 'Unnamed' ? 'Customer' : name;
}

function portalHref(
  threadId: string,
  filter: SupportInboxFilter,
  customerId: string | null,
): string {
  const search = new URLSearchParams({ thread: threadId, filter });
  if (customerId) search.set('customer', customerId);
  return `/messages?${search.toString()}`;
}

function textHref(
  conversationId: string,
  filter: SupportInboxFilter,
  customerId: string | null,
): string {
  const search = new URLSearchParams({ conversation: conversationId, filter });
  if (customerId) search.set('customer', customerId);
  return `/messages?${search.toString()}`;
}

function fromPortal(
  row: TenantSupportInboxRow,
  filter: SupportInboxFilter,
  customerId: string | null,
): UnifiedOfficeInboxRow {
  return {
    id: row.id,
    channel: 'portal',
    subject: row.subject,
    status: row.status,
    customerId: row.customer_id,
    customerName: row.customerName,
    lastMessageBody: row.lastMessageBody,
    lastMessageAt: row.lastMessageAt ?? row.updated_at,
    awaitingReply: row.awaitingReply,
    href: portalHref(row.id, filter, customerId),
  };
}

export async function loadUnifiedOfficeInbox(
  supabase: Admin,
  tenantId: string,
  options?: { filter?: SupportInboxFilter; customerId?: string | null },
): Promise<UnifiedOfficeInboxRow[]> {
  const filter = options?.filter ?? 'open';
  const customerId = options?.customerId ?? null;
  const portal = await loadTenantSupportInbox(supabase, tenantId, { filter, customerId });
  const rows = portal.map((row) => fromPortal(row, filter, customerId));

  if (filter !== 'closed') {
    rows.push(...(await loadTextInboxRows(supabase, tenantId, filter, customerId)));
  }

  return rows.sort((left, right) => compareInboxActivity(left.lastMessageAt, right.lastMessageAt));
}

async function loadTextInboxRows(
  admin: Admin,
  tenantId: string,
  filter: SupportInboxFilter,
  customerId: string | null,
): Promise<UnifiedOfficeInboxRow[]> {
  let query = admin
    .from('tenant_sms_conversations')
    .select(
      'id, customer_id, contact_phone_e164, last_message_at, last_message_preview, unread_count',
    )
    .eq('tenant_id', tenantId)
    .order('last_message_at', { ascending: false })
    .limit(200);

  if (customerId) query = query.eq('customer_id', customerId);

  const { data, error } = await query;
  if (error || !data?.length) return [];

  const ids = [
    ...new Set(data.map((row) => row.customer_id).filter((id): id is string => Boolean(id))),
  ];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const { data: customers } = await admin
      .from('customers')
      .select('id, customer_identities(first_name, last_name, full_name)')
      .eq('tenant_id', tenantId)
      .in('id', ids);
    for (const row of customers ?? []) {
      const identity = row.customer_identities as
        | { first_name: string | null; last_name: string | null; full_name: string | null }
        | { first_name: string | null; last_name: string | null; full_name: string | null }[]
        | null;
      const person = Array.isArray(identity) ? identity[0] : identity;
      names.set(row.id, customerLabel(person ?? null));
    }
  }

  return data.map((row) => ({
    id: row.id,
    channel: 'text' as const,
    subject: row.customer_id ? (names.get(row.customer_id) ?? 'Customer') : 'Unassigned number',
    status: 'open',
    customerId: row.customer_id,
    customerName: row.customer_id
      ? (names.get(row.customer_id) ?? 'Customer')
      : row.contact_phone_e164,
    lastMessageBody: row.last_message_preview || row.contact_phone_e164,
    lastMessageAt: row.last_message_at,
    awaitingReply: row.unread_count > 0,
    href: textHref(row.id, filter, customerId),
  }));
}
