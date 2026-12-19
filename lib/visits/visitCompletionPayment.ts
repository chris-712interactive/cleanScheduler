import { parseCentsFromDollars } from '@/lib/billing/parseMoney';
import {
  CUSTOMER_PAYMENT_METHOD_VALUES,
  type TenantPaymentMethod,
} from '@/lib/tenant/operationalSettings';

/** Largest on-site payment the completion form will record. $100,000. */
export const MAX_COMPLETION_PAYMENT_CENTS = 10_000_000;

export const MAX_COMPLETION_PAYMENT_REFERENCE_LENGTH = 200;

const METHOD_SET = new Set<string>(CUSTOMER_PAYMENT_METHOD_VALUES);

export type CompletionPaymentMethod = TenantPaymentMethod;

export function parseCompletionPaymentMethod(raw: string): CompletionPaymentMethod | null {
  const method = raw.trim().toLowerCase();
  if (!METHOD_SET.has(method)) return null;
  return method as CompletionPaymentMethod;
}

export function completionPaymentReferenceField(method: CompletionPaymentMethod): {
  label: string;
  placeholder: string;
  required: boolean;
} {
  if (method === 'check') {
    return { label: 'Check number', placeholder: '1234', required: true };
  }
  if (method === 'zelle') {
    return {
      label: 'Zelle confirmation',
      placeholder: 'Confirmation or reference',
      required: false,
    };
  }
  if (method === 'card') {
    return {
      label: 'Card confirmation',
      placeholder: 'Confirmation or reference',
      required: false,
    };
  }
  if (method === 'ach') {
    return { label: 'ACH confirmation', placeholder: 'Confirmation or reference', required: false };
  }
  if (method === 'cash') {
    return { label: 'Note', placeholder: 'Optional note', required: false };
  }
  return { label: 'Note', placeholder: 'Optional note', required: false };
}

export function parseCompletionPaymentReference(
  raw: string,
  method: CompletionPaymentMethod,
): { reference: string | null } | { error: string } {
  const reference = raw.trim();
  if (reference.length > MAX_COMPLETION_PAYMENT_REFERENCE_LENGTH) {
    return { error: 'Enter a payment reference of 200 characters or fewer.' };
  }
  if (method === 'check' && !reference) {
    return { error: 'Check number is required.' };
  }
  return { reference: reference || null };
}

export function parseCompletionPaymentAmountCents(
  raw: string,
  billedCents: number,
): { cents: number } | { error: string } {
  const cents = parseCentsFromDollars(raw);
  if (cents == null || cents <= 0) {
    return { error: 'Enter a payment amount greater than zero.' };
  }
  if (cents > MAX_COMPLETION_PAYMENT_CENTS) {
    return { error: 'Enter a payment of $100,000 or less.' };
  }
  if (billedCents > 0 && cents > billedCents) {
    return { error: 'The payment cannot be more than the job amount.' };
  }
  return { cents };
}

export function completionPaymentNotes(
  method: CompletionPaymentMethod,
  reference: string | null,
): string {
  if (method === 'check' && reference) {
    return `Check #${reference} (collected at job completion)`;
  }
  if (reference) {
    return `${reference} (collected at job completion)`;
  }
  return 'Collected at job completion';
}
