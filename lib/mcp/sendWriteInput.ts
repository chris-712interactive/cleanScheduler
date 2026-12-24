import { parseRecordId } from '@/lib/mcp/access';
import { parseIdempotencyKey, rejectWorkspaceArgument } from '@/lib/mcp/writeInput';
import { sanitizeConsultationNotes } from '@/lib/visits/consultationNotes';

function blockedSend(args: Record<string, unknown>, blocked: readonly string[]): string | null {
  for (const key of blocked) {
    if (key in args) {
      return 'This connector cannot change invoice status, charge a card, or delete a record from this tool.';
    }
  }
  return null;
}

export type SendInvoiceInput = {
  idempotencyKey: string;
  invoiceId: string;
};

export function parseSendInvoice(
  args: Record<string, unknown>,
): SendInvoiceInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = blockedSend(args, [
    'status',
    'charge',
    'delete',
    'amount_cents',
    'amount_paid_cents',
    'payment_method_id',
    'card',
    'stripe_invoice_id',
  ]);
  if (blocked) return { error: blocked };
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  const invoiceId = parseRecordId(typeof args.invoice_id === 'string' ? args.invoice_id : null);
  if (typeof invoiceId !== 'string') return invoiceId;
  return { idempotencyKey, invoiceId };
}

export type SendMessageInput = {
  idempotencyKey: string;
  threadId: string;
  body: string;
};

export function parseSendMessage(
  args: Record<string, unknown>,
): SendMessageInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  for (const key of ['sms', 'charge', 'delete', 'status']) {
    if (key in args) {
      return { error: 'This connector cannot send a text message or change conversation status.' };
    }
  }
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
