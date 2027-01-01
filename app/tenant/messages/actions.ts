'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { getAuthContext } from '@/lib/auth/session';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { tenantNavBadgesTag } from '@/lib/portal/cacheTags';
import { createTenantPortalDbClient } from '@/lib/supabase/server';
import { loadSupportAuthorDisplayName } from '@/lib/messaging/supportMessageAuthor';
import {
  canReplyToSupportThreads,
  membershipCanReplyToSupportThreads,
} from '@/lib/tenant/supportMessagingAccess';
import { sendStaffSupportReplyNotification } from '@/lib/tenant/supportMessageNotifications';
import { notifyCustomerOfStaffSupportReply } from '@/lib/messaging/supportPushNotifications';
import { createAdminClient } from '@/lib/supabase/server';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { startTenantSupportThread } from '@/lib/tenant/startTenantSupportThread';
import { startOfficeSmsConversation } from '@/lib/sms/startOfficeSmsConversation';

function revalidateSupportMessaging(tenantId: string, threadId: string, customerId: string) {
  revalidatePath('/messages');
  revalidatePath('/messages/texts');
  revalidatePath(`/customers/${customerId}`);
  revalidateTag(tenantNavBadgesTag(tenantId), 'max');
}

export async function startTenantSupportThreadAction(
  formData: FormData,
): Promise<{ error?: string; threadId?: string; conversationId?: string; delivery?: string }> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const subject = String(formData.get('subject') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();
  const channel = String(formData.get('channel') ?? 'portal').trim();

  if (!tenantSlug || !customerId || !body) {
    return { error: 'Pick a customer and write a message.' };
  }

  const membership = await requireTenantPortalAccess(tenantSlug, '/messages');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canReplyToSupportThreads(permissions)) {
    return { error: 'Your role can view conversations but not reply.' };
  }

  const auth = await getAuthContext();
  if (!auth?.user.id) {
    return { error: 'Sign in again to send this message.' };
  }

  if (channel === 'text') {
    const started = await startOfficeSmsConversation(admin, {
      tenantId: membership.tenantId,
      customerId,
      body,
    });
    if (!started.ok) return { error: started.error };
    revalidateSupportMessaging(membership.tenantId, started.conversationId, started.customerId);
    return { conversationId: started.conversationId, delivery: started.delivery };
  }

  const started = await startTenantSupportThread(admin, {
    tenantId: membership.tenantId,
    customerId,
    authorUserId: auth.user.id,
    subject,
    body,
  });
  if (!started.ok) return { error: started.error };

  revalidateSupportMessaging(membership.tenantId, started.threadId, started.customerId);
  return { threadId: started.threadId, delivery: started.delivery };
}

export async function replyToTenantSupportThreadAction(
  formData: FormData,
): Promise<{ error?: string }> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const threadId = String(formData.get('thread_id') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();

  if (!tenantSlug || !threadId || !body) {
    return { error: 'Enter a message before sending.' };
  }

  const membership = await requireTenantPortalAccess(tenantSlug, '/messages');
  if (!(await membershipCanReplyToSupportThreads(membership))) {
    return { error: 'Your role can view conversations but not reply.' };
  }

  const auth = await getAuthContext();
  if (!auth?.user.id) {
    return { error: 'Sign in again to send this reply.' };
  }

  const supabase = createTenantPortalDbClient();
  const { data: thread, error: threadError } = await supabase
    .from('customer_support_threads')
    .select('id, tenant_id, customer_id, status, subject')
    .eq('id', threadId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (threadError || !thread) {
    return { error: 'That conversation could not be found.' };
  }

  if (thread.status !== 'open') {
    return { error: 'This conversation is closed.' };
  }

  const authorDisplayName = await loadSupportAuthorDisplayName(supabase, auth.user.id);
  const { error } = await supabase.from('customer_support_messages').insert({
    thread_id: threadId,
    author_user_id: auth.user.id,
    author_display_name: authorDisplayName,
    body,
    is_from_customer: false,
  });

  if (error) {
    return { error: 'Could not send your reply. Try again.' };
  }

  await sendStaffSupportReplyNotification(supabase, {
    tenantId: membership.tenantId,
    threadId,
    customerId: thread.customer_id,
    subject: thread.subject,
    body,
  });
  await notifyCustomerOfStaffSupportReply(supabase, {
    tenantId: membership.tenantId,
    threadId,
    customerId: thread.customer_id,
    authorUserId: auth.user.id,
    subject: thread.subject,
    body,
  });

  revalidateSupportMessaging(membership.tenantId, threadId, thread.customer_id);
  return {};
}

export async function closeTenantSupportThreadAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const threadId = String(formData.get('thread_id') ?? '').trim();
  const returnTo = String(formData.get('return_to') ?? '/messages').trim() || '/messages';

  if (!tenantSlug || !threadId) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=missing`);
  }

  const membership = await requireTenantPortalAccess(tenantSlug, '/messages');
  if (!(await membershipCanReplyToSupportThreads(membership))) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=readonly`);
  }

  const supabase = createTenantPortalDbClient();
  const { data: thread, error: threadError } = await supabase
    .from('customer_support_threads')
    .select('id, tenant_id, customer_id')
    .eq('id', threadId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (threadError || !thread) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=missing`);
  }

  const { error } = await supabase
    .from('customer_support_threads')
    .update({ status: 'closed' })
    .eq('id', threadId)
    .eq('tenant_id', membership.tenantId);

  if (error) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=close`);
  }

  revalidateSupportMessaging(membership.tenantId, threadId, thread.customer_id);
  redirect(returnTo);
}

export async function reopenTenantSupportThreadAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const threadId = String(formData.get('thread_id') ?? '').trim();
  const returnTo = String(formData.get('return_to') ?? '/messages').trim() || '/messages';

  if (!tenantSlug || !threadId) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=missing`);
  }

  const membership = await requireTenantPortalAccess(tenantSlug, '/messages');
  if (!(await membershipCanReplyToSupportThreads(membership))) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=readonly`);
  }

  const supabase = createTenantPortalDbClient();
  const { data: thread, error: threadError } = await supabase
    .from('customer_support_threads')
    .select('id, tenant_id, customer_id')
    .eq('id', threadId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (threadError || !thread) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=missing`);
  }

  const { error } = await supabase
    .from('customer_support_threads')
    .update({ status: 'open' })
    .eq('id', threadId)
    .eq('tenant_id', membership.tenantId);

  if (error) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=reopen`);
  }

  revalidateSupportMessaging(membership.tenantId, threadId, thread.customer_id);
  redirect(returnTo);
}

export async function markTenantPortalRequestAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const threadId = String(formData.get('thread_id') ?? '').trim();
  const status = String(formData.get('status') ?? '').trim();
  const returnTo = String(formData.get('return_to') ?? '/messages').trim() || '/messages';

  if (!tenantSlug || !threadId || (status !== 'handled' && status !== 'declined')) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=missing`);
  }

  const membership = await requireTenantPortalAccess(tenantSlug, '/messages');
  if (!(await membershipCanReplyToSupportThreads(membership))) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=readonly`);
  }

  const supabase = createTenantPortalDbClient();
  const { data: thread } = await supabase
    .from('customer_support_threads')
    .select('id, tenant_id, customer_id')
    .eq('id', threadId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (!thread) {
    redirect(`${returnTo}${returnTo.includes('?') ? '&' : '?'}error=missing`);
  }

  await supabase
    .from('customer_portal_requests')
    .update({ status, handled_at: new Date().toISOString() })
    .eq('thread_id', threadId)
    .eq('tenant_id', membership.tenantId);

  revalidateSupportMessaging(membership.tenantId, threadId, thread.customer_id);
  redirect(returnTo);
}
