import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveTenantSmsCommunicationAllowed } from '@/lib/billing/smsCredits';
import { truncateSmsBodyPreview } from '@/lib/sms/estimateSmsSegments';
import { sendConversationReply } from '@/lib/sms/sendConversationReply';
import { smsNumberIsOptedOut } from '@/lib/sms/smsOptOut';
import type { Database } from '@/lib/supabase/database.types';
import { textStartEligibility } from '@/lib/tenant/officeMessageDelivery';
import { isOutboundSuppressed, suppressedProviderResult } from '@/lib/outbound/suppression';

type Admin = SupabaseClient<Database>;

export type StartOfficeSmsConversationResult =
  | { ok: true; conversationId: string; customerId: string; delivery: string }
  | { ok: false; error: string };

export async function startOfficeSmsConversation(
  admin: Admin,
  input: {
    tenantId: string;
    customerId: string;
    body: string;
  },
): Promise<StartOfficeSmsConversationResult> {
  const body = input.body.trim();
  if (!input.customerId || !body) {
    return { ok: false, error: 'Pick a customer and write a message.' };
  }

  const { data: customer, error: customerError } = await admin
    .from('customers')
    .select(
      `
      id,
      customer_identities ( phone ),
      tenant_customer_profiles ( sms_transactional_opt_in )
    `,
    )
    .eq('id', input.customerId)
    .eq('tenant_id', input.tenantId)
    .maybeSingle();

  if (customerError || !customer) {
    return { ok: false, error: 'That customer could not be found.' };
  }

  const identityRaw = customer.customer_identities as
    { phone: string | null } | { phone: string | null }[] | null;
  const identity = Array.isArray(identityRaw) ? identityRaw[0] : identityRaw;
  const profileRaw = customer.tenant_customer_profiles as
    { sms_transactional_opt_in: boolean } | { sms_transactional_opt_in: boolean }[] | null;
  const profile = Array.isArray(profileRaw) ? profileRaw[0] : profileRaw;

  const [{ data: settings }, smsAllowed] = await Promise.all([
    admin
      .from('tenant_operational_settings')
      .select('sms_inbound_e164')
      .eq('tenant_id', input.tenantId)
      .maybeSingle(),
    resolveTenantSmsCommunicationAllowed(admin, input.tenantId),
  ]);

  const inboundNumber = settings?.sms_inbound_e164 ?? null;
  const eligibility = textStartEligibility({
    smsAllowed,
    inboundNumber,
    phone: identity?.phone ?? null,
    optedIn: profile?.sms_transactional_opt_in === true,
    optedOut: false,
  });
  if (!eligibility.allowed) {
    return { ok: false, error: eligibility.reason };
  }

  if (await smsNumberIsOptedOut(admin, input.tenantId, eligibility.phone)) {
    return {
      ok: false,
      error: 'This number has opted out of texts. They can text START to opt back in.',
    };
  }

  if (isOutboundSuppressed()) {
    return suppressedProviderResult('sentdm', 'messages.send');
  }

  const conversationId = await ensureOfficeSmsConversation(admin, {
    tenantId: input.tenantId,
    customerId: input.customerId,
    contactPhone: eligibility.phone,
    tenantNumber: inboundNumber!,
  });
  if (!conversationId) {
    return { ok: false, error: 'Could not start that text conversation. Try again.' };
  }

  const sent = await sendConversationReply({
    admin,
    tenantId: input.tenantId,
    toPhone: eligibility.phone,
    body,
    channel: 'sms',
  });
  if (!sent.ok) return { ok: false, error: sent.error };

  const now = new Date().toISOString();
  await admin
    .from('tenant_sms_conversations')
    .update({
      last_message_at: now,
      last_message_preview: truncateSmsBodyPreview(body),
      updated_at: now,
    })
    .eq('id', conversationId)
    .eq('tenant_id', input.tenantId);

  return {
    ok: true,
    conversationId,
    customerId: input.customerId,
    delivery: 'Text sent.',
  };
}

async function ensureOfficeSmsConversation(
  admin: Admin,
  input: {
    tenantId: string;
    customerId: string;
    contactPhone: string;
    tenantNumber: string;
  },
): Promise<string | null> {
  const { data: existing, error: findError } = await admin
    .from('tenant_sms_conversations')
    .select('id')
    .eq('tenant_id', input.tenantId)
    .eq('tenant_number_e164', input.tenantNumber)
    .eq('contact_phone_e164', input.contactPhone)
    .maybeSingle();
  if (findError) return null;
  if (existing) return existing.id;

  const { data: created, error: insertError } = await admin
    .from('tenant_sms_conversations')
    .insert({
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      customer_link: 'staff',
      contact_phone_e164: input.contactPhone,
      tenant_number_e164: input.tenantNumber,
      unmatched: false,
      last_message_preview: '',
      unread_count: 0,
    })
    .select('id')
    .maybeSingle();

  if (insertError?.code === '23505') {
    const { data: raced } = await admin
      .from('tenant_sms_conversations')
      .select('id')
      .eq('tenant_id', input.tenantId)
      .eq('tenant_number_e164', input.tenantNumber)
      .eq('contact_phone_e164', input.contactPhone)
      .maybeSingle();
    return raced?.id ?? null;
  }

  return created?.id ?? null;
}
