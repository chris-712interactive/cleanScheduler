import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { previewMessageBody } from '@/lib/messaging/inboundSupportAlert';
import { dispatchSupportPushAlert } from '@/lib/messaging/supportPushDispatch';
import {
  adminPlatformTicketPushPath,
  customerPortalThreadPushPath,
  customerThreadPushPath,
  tenantPlatformTicketPushPath,
} from '@/lib/messaging/supportPushPaths';

type Admin = SupabaseClient<Database>;

function alertBody(subject: string, body: string): string {
  const preview = previewMessageBody(body, 180);
  const label = subject.trim();
  if (!label) return preview;
  return preview ? `${label} — ${preview}` : label;
}

/** Customer wrote on a workspace thread. Office subscriptions on that workspace. */
export async function notifyTenantOfficeOfCustomerSupportMessage(
  admin: Admin,
  input: {
    tenantId: string;
    threadId: string;
    authorUserId: string;
    subject: string;
    body: string;
  },
): Promise<void> {
  const path = customerThreadPushPath(input.threadId);
  if (!path) return;
  await dispatchSupportPushAlert(admin, {
    audience: 'tenant_office',
    tenantId: input.tenantId,
    excludeUserId: input.authorUserId,
    title: 'New customer message',
    body: alertBody(input.subject, input.body),
    path,
    tag: input.threadId,
  });
}

/** Workspace wrote to Clean Scheduler. Platform-admin subscriptions. */
export async function notifyPlatformAdminsOfTenantSupportMessage(
  admin: Admin,
  input: {
    ticketId: string;
    authorUserId: string;
    subject: string;
    body: string;
  },
): Promise<void> {
  const path = adminPlatformTicketPushPath(input.ticketId);
  if (!path) return;
  await dispatchSupportPushAlert(admin, {
    audience: 'platform_admin',
    tenantId: null,
    excludeUserId: input.authorUserId,
    title: 'New workspace support message',
    body: alertBody(input.subject, input.body),
    path,
    tag: input.ticketId,
  });
}

export type StaffSupportReplyPushOutcome =
  | { status: 'sent'; sent: number }
  | {
      status: 'skipped';
      reason:
        | 'unsafe-path'
        | 'no_customer'
        | 'no_user'
        | 'suppressed'
        | 'unconfigured'
        | 'no_subscription';
    }
  | { status: 'failed' };

/** Staff replied on a customer thread. That customer's portal subscriptions. */
export async function notifyCustomerOfStaffSupportReply(
  admin: Admin,
  input: {
    tenantId: string;
    threadId: string;
    customerId: string;
    authorUserId: string;
    subject: string;
    body: string;
  },
): Promise<StaffSupportReplyPushOutcome> {
  const path = customerPortalThreadPushPath(input.threadId);
  if (!path) return { status: 'skipped', reason: 'unsafe-path' };

  const { data: customer, error } = await admin
    .from('customers')
    .select('customer_identities ( auth_user_id )')
    .eq('id', input.customerId)
    .eq('tenant_id', input.tenantId)
    .maybeSingle();
  if (error || !customer) return { status: 'skipped', reason: 'no_customer' };

  const identity = customer.customer_identities as { auth_user_id: string | null } | null;
  const targetUserId = identity?.auth_user_id?.trim() ?? '';
  if (!targetUserId || targetUserId === input.authorUserId) {
    return { status: 'skipped', reason: 'no_user' };
  }

  const delivery = await dispatchSupportPushAlert(admin, {
    audience: 'customer_portal',
    tenantId: input.tenantId,
    excludeUserId: input.authorUserId,
    targetUserId,
    title: 'New message from your provider',
    body: alertBody(input.subject, input.body),
    path,
    tag: input.threadId,
  });
  if (delivery.skipped === 'suppressed') return { status: 'skipped', reason: 'suppressed' };
  if (delivery.skipped === 'unconfigured') return { status: 'skipped', reason: 'unconfigured' };
  if (delivery.skipped === 'unsafe-path') return { status: 'skipped', reason: 'unsafe-path' };
  if (delivery.sent > 0) return { status: 'sent', sent: delivery.sent };
  if (delivery.skipped == null && delivery.pruned === 0) {
    return { status: 'skipped', reason: 'no_subscription' };
  }
  return { status: 'failed' };
}

/** Platform staff replied. Office subscriptions for that workspace. */
export async function notifyTenantOfficeOfPlatformSupportReply(
  admin: Admin,
  input: {
    tenantId: string;
    ticketId: string;
    authorUserId: string;
    subject: string;
    body: string;
  },
): Promise<void> {
  const path = tenantPlatformTicketPushPath(input.ticketId);
  if (!path) return;
  await dispatchSupportPushAlert(admin, {
    audience: 'tenant_office',
    tenantId: input.tenantId,
    excludeUserId: input.authorUserId,
    title: 'Clean Scheduler replied',
    body: alertBody(input.subject, input.body),
    path,
    tag: input.ticketId,
  });
}
