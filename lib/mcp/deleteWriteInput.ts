import { parseRecordId } from '@/lib/mcp/access';
import { parseIdempotencyKey, rejectWorkspaceArgument } from '@/lib/mcp/writeInput';

export type DeleteVisitInput = {
  idempotencyKey: string;
  visitId: string;
  coverageParty: 'company' | 'customer' | null;
};

function parseConfirm(value: unknown): true | { error: string } {
  if (value === true) return true;
  return { error: 'confirm must be true before a record can be deleted.' };
}

export function parseDeleteVisit(
  args: Record<string, unknown>,
): DeleteVisitInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const confirm = parseConfirm(args.confirm);
  if (confirm !== true) return confirm;
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  const visitId = parseRecordId(typeof args.visit_id === 'string' ? args.visit_id : null);
  if (typeof visitId !== 'string') return visitId;
  let coverageParty: 'company' | 'customer' | null = null;
  if ('coverage_party' in args && args.coverage_party != null && args.coverage_party !== '') {
    if (args.coverage_party !== 'company' && args.coverage_party !== 'customer') {
      return { error: 'coverage_party must be company or customer.' };
    }
    coverageParty = args.coverage_party;
  }
  return { idempotencyKey, visitId, coverageParty };
}

export function parseRefusedDelete(
  args: Record<string, unknown>,
  reason: string,
): { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const confirm = parseConfirm(args.confirm);
  if (confirm !== true) return confirm;
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  return { error: reason };
}

export const CLIENT_DELETE_REFUSED =
  'The office cannot delete a client, so this connector will not delete one.';
export const QUOTE_DELETE_REFUSED =
  'The office cannot delete a quote, so this connector will not delete one.';
export const NOTE_DELETE_REFUSED =
  'Notes are fields on a client, visit, or quote. Clear them with the matching update tool.';
export const INVOICE_DELETE_REFUSED =
  'The office cannot delete an invoice, including a draft or a paid invoice.';
