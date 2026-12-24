import { parseRecordId } from '@/lib/mcp/access';
import { parseIdempotencyKey, rejectWorkspaceArgument } from '@/lib/mcp/writeInput';
import { sanitizeConsultationNotes } from '@/lib/visits/consultationNotes';

const MAX_CENTS = 10_000_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const OFFLINE_METHODS = ['cash', 'check', 'zelle', 'ach', 'other'] as const;

export type OfflinePaymentMethod = (typeof OFFLINE_METHODS)[number];

function blockedBilling(args: Record<string, unknown>, blocked: readonly string[]): string | null {
  for (const key of blocked) {
    if (key in args) {
      return 'This connector cannot send an invoice, charge a card, or change invoice status.';
    }
  }
  return null;
}

function textField(
  value: unknown,
  label: string,
  min: number,
  max: number,
): string | { error: string } {
  if (typeof value !== 'string') return { error: `${label} must be text.` };
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    return { error: `${label} must be ${min} to ${max} characters.` };
  }
  return trimmed;
}

function notesField(value: unknown): string | { error: string } {
  if (typeof value !== 'string') return { error: 'notes must be text.' };
  const notes = sanitizeConsultationNotes(value);
  if (!notes) return { error: 'notes cannot be empty.' };
  return notes;
}

function parseAmountCents(value: unknown): number | { error: string } {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_CENTS) {
    return { error: 'amount_cents must be a whole number from 1 to 10000000.' };
  }
  return value;
}

function parseDueDate(value: unknown): string | { error: string } {
  if (typeof value !== 'string' || !DATE_RE.test(value.trim())) {
    return { error: 'due_date must be YYYY-MM-DD.' };
  }
  const day = value.trim();
  const parsed = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    return { error: 'due_date must be YYYY-MM-DD.' };
  }
  return parsed.toISOString();
}

export type CreateInvoiceInput = {
  idempotencyKey: string;
  customerId: string;
  title: string;
  amountCents: number;
  notes: string | null;
  dueDate: string | null;
  propertyId: string | null;
  quoteId: string | null;
};

export function parseCreateInvoice(
  args: Record<string, unknown>,
): CreateInvoiceInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = blockedBilling(args, [
    'status',
    'send',
    'charge',
    'delete',
    'amount_paid_cents',
    'stripe_invoice_id',
    'payment_method_id',
    'card',
  ]);
  if (blocked) return { error: blocked };
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  const customerId = parseRecordId(typeof args.customer_id === 'string' ? args.customer_id : null);
  if (typeof customerId !== 'string') return customerId;
  let title = 'Invoice';
  if ('title' in args) {
    const parsed = textField(args.title, 'title', 1, 160);
    if (typeof parsed !== 'string') return parsed;
    title = parsed;
  }
  const amountCents = parseAmountCents(args.amount_cents);
  if (typeof amountCents !== 'number') return amountCents;
  let notes: string | null = null;
  if ('notes' in args) {
    const parsed = notesField(args.notes);
    if (typeof parsed !== 'string') return parsed;
    notes = parsed;
  }
  let dueDate: string | null = null;
  if ('due_date' in args && args.due_date != null && args.due_date !== '') {
    const parsed = parseDueDate(args.due_date);
    if (typeof parsed !== 'string') return parsed;
    dueDate = parsed;
  }
  let propertyId: string | null = null;
  if ('property_id' in args && args.property_id != null && args.property_id !== '') {
    const parsed = parseRecordId(typeof args.property_id === 'string' ? args.property_id : null);
    if (typeof parsed !== 'string') return parsed;
    propertyId = parsed;
  }
  let quoteId: string | null = null;
  if ('quote_id' in args && args.quote_id != null && args.quote_id !== '') {
    const parsed = parseRecordId(typeof args.quote_id === 'string' ? args.quote_id : null);
    if (typeof parsed !== 'string') return parsed;
    quoteId = parsed;
  }
  return {
    idempotencyKey,
    customerId,
    title,
    amountCents,
    notes,
    dueDate,
    propertyId,
    quoteId,
  };
}

export type UpdateInvoiceInput = {
  invoiceId: string;
  idempotencyKey: string | null;
  title?: string;
  notes?: string;
  dueDate?: string;
};

export function parseUpdateInvoice(
  args: Record<string, unknown>,
): UpdateInvoiceInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = blockedBilling(args, [
    'status',
    'send',
    'charge',
    'delete',
    'amount_cents',
    'amount_paid_cents',
    'customer_id',
    'stripe_invoice_id',
    'payment_method_id',
    'card',
  ]);
  if (blocked) return { error: blocked };
  const invoiceId = parseRecordId(typeof args.invoice_id === 'string' ? args.invoice_id : null);
  if (typeof invoiceId !== 'string') return invoiceId;
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, false);
  if (idempotencyKey && typeof idempotencyKey !== 'string') return idempotencyKey;
  const patch: UpdateInvoiceInput = { invoiceId, idempotencyKey };
  if ('title' in args) {
    const title = textField(args.title, 'title', 1, 160);
    if (typeof title !== 'string') return title;
    patch.title = title;
  }
  if ('notes' in args) {
    const notes = notesField(args.notes);
    if (typeof notes !== 'string') return notes;
    patch.notes = notes;
  }
  if ('due_date' in args) {
    const dueDate = parseDueDate(args.due_date);
    if (typeof dueDate !== 'string') return dueDate;
    patch.dueDate = dueDate;
  }
  if (!patch.title && !patch.notes && !patch.dueDate) {
    return { error: 'Provide a title, notes, or due date to update.' };
  }
  return patch;
}

export type RecordPaymentInput = {
  idempotencyKey: string;
  invoiceId: string;
  amountCents: number;
  method: OfflinePaymentMethod;
  notes: string | null;
  checkNumber: string | null;
  zelleConfirmation: string | null;
};

export function parseRecordPayment(
  args: Record<string, unknown>,
): RecordPaymentInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = blockedBilling(args, [
    'charge',
    'delete',
    'status',
    'send',
    'card',
    'payment_method_id',
    'stripe_payment_intent_id',
    'stripe_charge_id',
    'stripe_checkout_session_id',
    'capture',
  ]);
  if (blocked) return { error: blocked };
  if (args.method === 'card') {
    return { error: 'Card charges stay in the office. Record cash, check, Zelle, ACH, or other.' };
  }
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  const invoiceId = parseRecordId(typeof args.invoice_id === 'string' ? args.invoice_id : null);
  if (typeof invoiceId !== 'string') return invoiceId;
  const amountCents = parseAmountCents(args.amount_cents);
  if (typeof amountCents !== 'number') return amountCents;
  let method: OfflinePaymentMethod = 'other';
  if ('method' in args && args.method != null && args.method !== '') {
    if (
      typeof args.method !== 'string' ||
      !(OFFLINE_METHODS as readonly string[]).includes(args.method)
    ) {
      return { error: 'method must be cash, check, zelle, ach, or other.' };
    }
    method = args.method as OfflinePaymentMethod;
  }
  let notes: string | null = null;
  if ('notes' in args) {
    const parsed = notesField(args.notes);
    if (typeof parsed !== 'string') return parsed;
    notes = parsed;
  }
  let checkNumber: string | null = null;
  if ('check_number' in args && args.check_number != null && args.check_number !== '') {
    const parsed = textField(args.check_number, 'check_number', 1, 40);
    if (typeof parsed !== 'string') return parsed;
    checkNumber = parsed;
  }
  let zelleConfirmation: string | null = null;
  if (
    'zelle_confirmation' in args &&
    args.zelle_confirmation != null &&
    args.zelle_confirmation !== ''
  ) {
    const parsed = textField(args.zelle_confirmation, 'zelle_confirmation', 1, 80);
    if (typeof parsed !== 'string') return parsed;
    zelleConfirmation = parsed;
  }
  return {
    idempotencyKey,
    invoiceId,
    amountCents,
    method,
    notes,
    checkNumber: method === 'check' ? checkNumber : null,
    zelleConfirmation: method === 'zelle' ? zelleConfirmation : null,
  };
}
