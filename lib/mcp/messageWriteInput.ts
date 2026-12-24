import { parseRecordId } from '@/lib/mcp/access';
import { parseIdempotencyKey, rejectWorkspaceArgument } from '@/lib/mcp/writeInput';
import { sanitizeConsultationNotes } from '@/lib/visits/consultationNotes';

function blockedMessage(args: Record<string, unknown>): string | null {
  for (const key of ['send', 'email', 'sms', 'notify', 'charge', 'delete', 'status']) {
    if (key in args) {
      return 'This connector cannot send email or text messages.';
    }
  }
  return null;
}

export type CreateMessageInput = {
  idempotencyKey: string;
  threadId: string;
  body: string;
};

export function parseCreateMessage(
  args: Record<string, unknown>,
): CreateMessageInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = blockedMessage(args);
  if (blocked) return { error: blocked };
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  const threadId = parseRecordId(typeof args.thread_id === 'string' ? args.thread_id : null);
  if (typeof threadId !== 'string') return threadId;
  if (typeof args.body !== 'string') return { error: 'body must be text.' };
  const body = sanitizeConsultationNotes(args.body);
  if (!body) return { error: 'body cannot be empty.' };
  return { idempotencyKey, threadId, body };
}
