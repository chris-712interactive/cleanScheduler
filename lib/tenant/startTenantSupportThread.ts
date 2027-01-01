import type { SupabaseClient } from '@supabase/supabase-js';
import { loadSupportAuthorDisplayName } from '@/lib/messaging/supportMessageAuthor';
import { notifyCustomerOfStaffSupportReply } from '@/lib/messaging/supportPushNotifications';
import type { Database } from '@/lib/supabase/database.types';
import { ensureCustomerPortalInvite } from '@/lib/tenant/customerPortalInvite';
import { portalDeliverySummary } from '@/lib/tenant/officeMessageDelivery';
import { sendStaffSupportReplyNotification } from '@/lib/tenant/supportMessageNotifications';

type Admin = SupabaseClient<Database>;

export type StartTenantSupportThreadResult =
  | { ok: true; threadId: string; customerId: string; delivery: string }
  | { ok: false; error: string };

export async function startTenantSupportThread(
  admin: Admin,
  input: {
    tenantId: string;
    customerId: string;
    authorUserId: string;
    subject: string;
    body: string;
  },
): Promise<StartTenantSupportThreadResult> {
  const subject = input.subject.trim() || 'Message';
  const body = input.body.trim();
  if (!input.customerId || !body) {
    return { ok: false, error: 'Pick a customer and write a message.' };
  }

  const { data: customer, error: customerError } = await admin
    .from('customers')
    .select('id, customer_identities ( email, auth_user_id )')
    .eq('id', input.customerId)
    .eq('tenant_id', input.tenantId)
    .maybeSingle();

  if (customerError || !customer) {
    return { ok: false, error: 'That customer could not be found.' };
  }

  const since = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: recentThread } = await admin
    .from('customer_support_threads')
    .select('id')
    .eq('tenant_id', input.tenantId)
    .eq('customer_id', input.customerId)
    .eq('subject', subject)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (recentThread?.id) {
    return {
      ok: false,
      error: 'A matching conversation was just started. Open that thread instead of sending again.',
    };
  }

  const identityRaw = customer.customer_identities as
    | { email: string | null; auth_user_id: string | null }
    | { email: string | null; auth_user_id: string | null }[]
    | null;
  const identity = Array.isArray(identityRaw) ? identityRaw[0] : identityRaw;
  const portalLinked = Boolean(identity?.auth_user_id);

  const { data: thread, error: threadError } = await admin
    .from('customer_support_threads')
    .insert({
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      subject,
    })
    .select('id')
    .single();

  if (threadError || !thread) {
    return { ok: false, error: 'Could not start that conversation. Try again.' };
  }

  const authorDisplayName = await loadSupportAuthorDisplayName(admin, input.authorUserId);
  const { error: messageError } = await admin.from('customer_support_messages').insert({
    thread_id: thread.id,
    author_user_id: input.authorUserId,
    author_display_name: authorDisplayName,
    body,
    is_from_customer: false,
  });

  if (messageError) {
    return { ok: false, error: 'Could not send your message. Try again.' };
  }

  let inviteUrl: string | null = null;
  let inviteFailed = false;
  if (!portalLinked) {
    const invite = await ensureCustomerPortalInvite({
      admin,
      tenantId: input.tenantId,
      customerId: input.customerId,
      invitedByUserId: input.authorUserId,
      returnPath: `/messages/${thread.id}`,
      sendEmail: false,
    });
    if (invite.ok && !invite.alreadyLinked) {
      inviteUrl = invite.acceptUrl;
    } else if (!invite.ok) {
      inviteFailed = true;
    }
  }

  const email = await sendStaffSupportReplyNotification(admin, {
    tenantId: input.tenantId,
    threadId: thread.id,
    customerId: input.customerId,
    subject,
    body,
    portalInviteUrl: inviteUrl,
  });

  let invited = Boolean(inviteUrl) && email.status === 'sent';
  let inviteNotEmailed = false;
  if (!portalLinked && inviteUrl && email.status !== 'sent') {
    const mailedInvite = await ensureCustomerPortalInvite({
      admin,
      tenantId: input.tenantId,
      customerId: input.customerId,
      invitedByUserId: input.authorUserId,
      returnPath: `/messages/${thread.id}`,
      sendEmail: true,
    });
    invited = mailedInvite.ok && !mailedInvite.alreadyLinked && mailedInvite.emailed;
    inviteNotEmailed = mailedInvite.ok && !mailedInvite.alreadyLinked && !mailedInvite.emailed;
    if (!invited && !inviteNotEmailed) inviteFailed = true;
  }

  await notifyCustomerOfStaffSupportReply(admin, {
    tenantId: input.tenantId,
    threadId: thread.id,
    customerId: input.customerId,
    authorUserId: input.authorUserId,
    subject,
    body,
  });

  return {
    ok: true,
    threadId: thread.id,
    customerId: input.customerId,
    delivery: portalDeliverySummary({
      emailStatus: email.status,
      emailReason: email.status === 'skipped' ? email.reason : undefined,
      invited,
      inviteFailed: inviteFailed && !invited,
      inviteNotEmailed,
    }),
  };
}
