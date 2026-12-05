'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';
import { sendConversationReply } from '@/lib/sms/sendConversationReply';
import { createAdminClient } from '@/lib/supabase/server';
import { canReplyToSupportThreads } from '@/lib/tenant/supportMessagingAccess';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';

export type SmsActionState = { error?: string; success?: string };

function slugOf(formData: FormData): string {
  return String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
}

export async function replyToSmsConversationAction(
  _previous: SmsActionState,
  formData: FormData,
): Promise<SmsActionState> {
  const tenantSlug = slugOf(formData);
  const conversationId = String(formData.get('conversation_id') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();
  if (!tenantSlug || !conversationId || !body) {
    return { error: 'Enter a message before sending.' };
  }

  const membership = await requireTenantPortalAccess(tenantSlug, '/messages/texts');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canReplyToSupportThreads(permissions)) {
    return { error: 'Your role can view conversations but not reply.' };
  }

  const { data: conversation, error: findError } = await admin
    .from('tenant_sms_conversations')
    .select('id, contact_phone_e164')
    .eq('id', conversationId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (findError || !conversation) {
    return { error: 'That conversation could not be found.' };
  }

  const { data: latest } = await admin
    .from('tenant_sms_conversation_messages')
    .select('channel')
    .eq('tenant_id', membership.tenantId)
    .eq('conversation_id', conversationId)
    .eq('direction', 'inbound')
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const channel = latest?.channel;
  const sent = await sendConversationReply({
    admin,
    tenantId: membership.tenantId,
    toPhone: conversation.contact_phone_e164,
    body,
    channel:
      channel === 'sms' || channel === 'mms' || channel === 'whatsapp' || channel === 'rcs'
        ? channel
        : 'sms',
  });

  if (!sent.ok) return { error: sent.error };

  revalidatePath('/messages/texts');
  return { success: 'Reply sent.' };
}

export async function saveSmsInboundNumberAction(
  _previous: SmsActionState,
  formData: FormData,
): Promise<SmsActionState> {
  const tenantSlug = slugOf(formData);
  const raw = String(formData.get('sms_inbound_e164') ?? '').trim();
  if (!tenantSlug) return { error: 'That number could not be saved.' };

  const membership = await requireTenantPortalAccess(tenantSlug, '/messages/texts');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canReplyToSupportThreads(permissions)) {
    return { error: 'Your role can view conversations but not change the text number.' };
  }

  const phone = raw ? normalizePhoneToE164(raw) : null;
  if (raw && !phone) return { error: 'Enter a valid mobile number.' };

  const { error } = await admin
    .from('tenant_operational_settings')
    .update({ sms_inbound_e164: phone })
    .eq('tenant_id', membership.tenantId);

  if (error?.code === '23505') {
    return { error: 'That number is already used by another workspace.' };
  }
  if (error) return { error: 'That number could not be saved.' };

  revalidatePath('/messages/texts');
  return { success: phone ? 'Receiving number saved.' : 'Receiving number cleared.' };
}
