import { parseRecordId } from '@/lib/mcp/access';
import { parseIdempotencyKey, rejectWorkspaceArgument } from '@/lib/mcp/writeInput';

const BLOCKED = [
  'card',
  'card_number',
  'cvc',
  'cvv',
  'account_number',
  'routing_number',
  'stripe_payment_method_id',
  'stripe_payment_intent_id',
  'stripe_charge_id',
  'status',
  'send',
  'delete',
  'capture',
] as const;

export type ChargeSavedPaymentMethodInput = {
  idempotencyKey: string;
  invoiceId: string;
  paymentMethodId: string;
};

export function parseChargeSavedPaymentMethod(
  args: Record<string, unknown>,
): ChargeSavedPaymentMethodInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  for (const key of BLOCKED) {
    if (key in args) {
      return {
        error:
          'Charge a saved card or bank account by payment_method_id. Card and bank numbers are not accepted.',
      };
    }
  }
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  const invoiceId = parseRecordId(typeof args.invoice_id === 'string' ? args.invoice_id : null);
  if (typeof invoiceId !== 'string') return invoiceId;
  const paymentMethodId = parseRecordId(
    typeof args.payment_method_id === 'string' ? args.payment_method_id : null,
  );
  if (typeof paymentMethodId !== 'string') return paymentMethodId;
  return { idempotencyKey, invoiceId, paymentMethodId };
}
