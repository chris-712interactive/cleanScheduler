import type { SupabaseClient } from '@supabase/supabase-js';
import { sendTenantInvoiceEmailForInvoice } from '@/lib/billing/sendTenantInvoiceEmail';
import type { McpActor } from '@/lib/mcp/access';
import { parseSendInvoice, parseSendMessage } from '@/lib/mcp/sendWriteInput';
import { workspaceRow } from '@/lib/mcp/writeInput';
import { claimWrite, finishClaim, releaseClaim, type WriteOutcome } from '@/lib/mcp/writes';
import { loadSupportAuthorDisplayName } from '@/lib/messaging/supportMessageAuthor';
import { notifyCustomerOfStaffSupportReply } from '@/lib/messaging/supportPushNotifications';
import { sendStaffSupportReplyNotification } from '@/lib/tenant/supportMessageNotifications';
import type { Database } from '@/lib/supabase/database.types';

type Db = SupabaseClient<Database>;

async function tenantSlug(admin: Db, tenantId: string): Promise<string | null> {
  const { data, error } = await admin
    .from('tenants')
    .select('id, slug')
    .eq('id', tenantId)
    .maybeSingle();
  if (error) throw error;
  const slug = data?.slug?.trim();
  return slug || null;
}

/**
 * Email a workspace invoice through the office send helper.
 * Status stays as stored. The helper owns Resend configuration, recipient, and
 * OUTBOUND_SUPPRESSED.
 */
export async function sendInvoice(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseSendInvoice(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'send_invoice', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data, error } = await admin
    .from('tenant_invoices')
    .select('id, tenant_id, status')
    .eq('id', input.invoiceId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const invoice = workspaceRow(actor, data);
  if (!invoice) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That invoice was not found in this workspace.' };
  }
  if (invoice.status === 'void') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'A void invoice cannot be sent.' };
  }
  const slug = await tenantSlug(admin, actor.tenantId);
  if (!slug) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not send that invoice.' };
  }
  const sent = await sendTenantInvoiceEmailForInvoice(admin, {
    tenantId: actor.tenantId,
    tenantSlug: slug,
    invoiceId: invoice.id,
  });
  if (!sent.ok) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: sent.error };
  }
  const body = {
    invoice_id: invoice.id,
    status: invoice.status,
    emailed: true,
  };
  await finishClaim(admin, actor, claim, 'send_invoice', input.idempotencyKey, body, invoice.id);
  return { ok: true, body };
}

/**
 * Save a staff reply and send the same customer email and push the office reply
 * action sends. SMS is not used on that path.
 */
export async function sendMessage(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseSendMessage(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'send_message', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data, error } = await admin
    .from('customer_support_threads')
    .select('id, tenant_id, customer_id, status, subject')
    .eq('id', input.threadId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const thread = workspaceRow(actor, data);
  if (!thread) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That conversation was not found in this workspace.' };
  }
  if (thread.status !== 'open') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'This conversation is closed.' };
  }
  const authorDisplayName = await loadSupportAuthorDisplayName(admin, actor.userId);
  const inserted = await admin
    .from('customer_support_messages')
    .insert({
      thread_id: thread.id,
      author_user_id: actor.userId,
      author_display_name: authorDisplayName,
      body: input.body,
      is_from_customer: false,
    })
    .select('id, thread_id')
    .maybeSingle();
  if (inserted.error || !inserted.data?.id) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not save that message.' };
  }
  const email = await sendStaffSupportReplyNotification(admin, {
    tenantId: actor.tenantId,
    threadId: thread.id,
    customerId: thread.customer_id,
    subject: thread.subject,
    body: input.body,
  });
  const push = await notifyCustomerOfStaffSupportReply(admin, {
    tenantId: actor.tenantId,
    threadId: thread.id,
    customerId: thread.customer_id,
    authorUserId: actor.userId,
    subject: thread.subject,
    body: input.body,
  });
  const emailStatus = email?.status ?? 'failed';
  const pushStatus = push?.status ?? 'failed';
  const body = {
    message_id: inserted.data.id,
    thread_id: thread.id,
    emailed: emailStatus === 'sent',
    email: emailStatus,
    pushed: pushStatus === 'sent',
    push: pushStatus,
  };
  await finishClaim(
    admin,
    actor,
    claim,
    'send_message',
    input.idempotencyKey,
    body,
    inserted.data.id,
  );
  return { ok: true, body };
}
