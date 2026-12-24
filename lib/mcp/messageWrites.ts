import type { SupabaseClient } from '@supabase/supabase-js';
import type { McpActor } from '@/lib/mcp/access';
import { parseCreateMessage } from '@/lib/mcp/messageWriteInput';
import { workspaceRow } from '@/lib/mcp/writeInput';
import { claimWrite, finishClaim, releaseClaim, type WriteOutcome } from '@/lib/mcp/writes';
import { loadSupportAuthorDisplayName } from '@/lib/messaging/supportMessageAuthor';
import type { Database } from '@/lib/supabase/database.types';

type Db = SupabaseClient<Database>;

/**
 * Store a staff reply on an open support thread. Does not email the customer
 * or send SMS. The office reply action still owns outbound notification.
 */
export async function createMessage(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseCreateMessage(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'create_message', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data, error } = await admin
    .from('customer_support_threads')
    .select('id, tenant_id, customer_id, status')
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
  const body = {
    message_id: inserted.data.id,
    thread_id: thread.id,
    emailed: false,
  };
  await finishClaim(
    admin,
    actor,
    claim,
    'create_message',
    input.idempotencyKey,
    body,
    inserted.data.id,
  );
  return { ok: true, body };
}
