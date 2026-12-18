import { sanitizeConsultationNotes } from '@/lib/visits/consultationNotes';
import { parseRecordId, type McpActor } from '@/lib/mcp/access';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{8,80}$/;
const MAX_VISIT_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CENTS = 10_000_000;

export function workspaceRow<T extends { tenant_id: string }>(
  actor: McpActor,
  row: T | null | undefined,
): T | null {
  if (!row || row.tenant_id !== actor.tenantId) return null;
  return row;
}

export function rejectWorkspaceArgument(args: Record<string, unknown>): string | null {
  if ('tenant_id' in args || 'tenantId' in args) {
    return 'The workspace comes from the connection.';
  }
  return null;
}

function rejectBlocked(args: Record<string, unknown>, blocked: readonly string[]): string | null {
  for (const key of blocked) {
    if (key in args) {
      return 'This connector cannot change billing, status, crew, or send a quote.';
    }
  }
  return null;
}

export function parseIdempotencyKey(
  value: unknown,
  required: boolean,
): string | null | { error: string } {
  if (value == null || value === '') {
    if (required)
      return { error: 'idempotency_key is required and must be 8 to 80 letters, numbers, _ or -.' };
    return null;
  }
  if (typeof value !== 'string' || !IDEMPOTENCY_RE.test(value)) {
    return { error: 'idempotency_key must be 8 to 80 letters, numbers, _ or -.' };
  }
  return value;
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

function optionalText(
  args: Record<string, unknown>,
  key: string,
  label: string,
  max: number,
): string | undefined | { error: string } {
  if (!(key in args)) return undefined;
  const parsed = textField(args[key], label, 1, max);
  if (typeof parsed !== 'string') return parsed;
  return parsed;
}

function notesField(value: unknown): string | { error: string } {
  if (typeof value !== 'string') return { error: 'notes must be text.' };
  const notes = sanitizeConsultationNotes(value);
  if (!notes) return { error: 'notes cannot be empty.' };
  return notes;
}

export type CreateClientInput = {
  idempotencyKey: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  notes: string | null;
  address: {
    line1: string;
    line2: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
  } | null;
};

export function parseCreateClient(
  args: Record<string, unknown>,
): CreateClientInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = rejectBlocked(args, [
    'status',
    'amount_cents',
    'expected_amount_cents',
    'charge',
    'delete',
  ]);
  if (blocked) return { error: blocked };
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  const firstName = textField(args.first_name, 'first_name', 1, 80);
  if (typeof firstName !== 'string') return firstName;
  let lastName = '';
  if ('last_name' in args) {
    if (typeof args.last_name !== 'string') return { error: 'last_name must be text.' };
    lastName = args.last_name.trim();
    if (lastName.length > 80) return { error: 'last_name must be at most 80 characters.' };
  }
  let email: string | null = null;
  if ('email' in args && args.email != null && args.email !== '') {
    if (typeof args.email !== 'string') return { error: 'email must be text.' };
    email = args.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 200)
      return { error: 'email is not a valid address.' };
  }
  const phone = optionalText(args, 'phone', 'phone', 40);
  if (phone && typeof phone !== 'string') return phone;
  const companyName = optionalText(args, 'company_name', 'company_name', 120);
  if (companyName && typeof companyName !== 'string') return companyName;
  let notes: string | null = null;
  if ('notes' in args) {
    const parsed = notesField(args.notes);
    if (typeof parsed !== 'string') return parsed;
    notes = parsed;
  }
  const address = parseAddress(args);
  if (address && 'error' in address) return address;
  return {
    idempotencyKey,
    firstName,
    lastName,
    email,
    phone: phone ?? null,
    companyName: companyName ?? null,
    notes,
    address,
  };
}

function parseAddress(
  args: Record<string, unknown>,
): CreateClientInput['address'] | { error: string } | null {
  const keys = ['address_line1', 'address_line2', 'city', 'state', 'postal_code'] as const;
  if (!keys.some((key) => key in args)) return null;
  const line1 = textField(args.address_line1, 'address_line1', 1, 120);
  if (typeof line1 !== 'string') return line1;
  const line2 = optionalText(args, 'address_line2', 'address_line2', 120);
  if (line2 && typeof line2 !== 'string') return line2;
  const city = optionalText(args, 'city', 'city', 80);
  if (city && typeof city !== 'string') return city;
  const state = optionalText(args, 'state', 'state', 40);
  if (state && typeof state !== 'string') return state;
  const postalCode = optionalText(args, 'postal_code', 'postal_code', 20);
  if (postalCode && typeof postalCode !== 'string') return postalCode;
  return {
    line1,
    line2: line2 ?? null,
    city: city ?? null,
    state: state ?? null,
    postalCode: postalCode ?? null,
  };
}

export type UpdateClientInput = {
  clientId: string;
  idempotencyKey: string | null;
  firstName?: string;
  lastName?: string;
  phone?: string;
  companyName?: string;
  notes?: string;
};

export function parseUpdateClient(
  args: Record<string, unknown>,
): UpdateClientInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = rejectBlocked(args, ['email', 'status', 'delete', 'charge', 'amount_cents']);
  if (blocked) return { error: blocked };
  const clientId = parseRecordId(typeof args.client_id === 'string' ? args.client_id : null);
  if (typeof clientId !== 'string') return clientId;
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, false);
  if (idempotencyKey && typeof idempotencyKey !== 'string') return idempotencyKey;
  const patch: UpdateClientInput = { clientId, idempotencyKey };
  if ('first_name' in args) {
    const firstName = textField(args.first_name, 'first_name', 1, 80);
    if (typeof firstName !== 'string') return firstName;
    patch.firstName = firstName;
  }
  if ('last_name' in args) {
    if (typeof args.last_name !== 'string' || args.last_name.trim().length > 80) {
      return { error: 'last_name must be text of at most 80 characters.' };
    }
    patch.lastName = args.last_name.trim();
  }
  const phone = optionalText(args, 'phone', 'phone', 40);
  if (phone && typeof phone !== 'string') return phone;
  if (typeof phone === 'string') patch.phone = phone;
  const companyName = optionalText(args, 'company_name', 'company_name', 120);
  if (companyName && typeof companyName !== 'string') return companyName;
  if (typeof companyName === 'string') patch.companyName = companyName;
  if ('notes' in args) {
    const notes = notesField(args.notes);
    if (typeof notes !== 'string') return notes;
    patch.notes = notes;
  }
  if (
    patch.firstName == null &&
    patch.lastName == null &&
    patch.phone == null &&
    patch.companyName == null &&
    patch.notes == null
  ) {
    return { error: 'Provide a name, phone, company, or notes to update.' };
  }
  return patch;
}

export type CreateVisitInput = {
  idempotencyKey: string;
  customerId: string;
  title: string;
  notes: string | null;
  startsAt: string;
  endsAt: string;
};

export function parseCreateVisit(
  args: Record<string, unknown>,
): CreateVisitInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = rejectBlocked(args, [
    'status',
    'expected_amount_cents',
    'amount_cents',
    'assignee_user_id',
    'quote_id',
    'invoice_id',
    'charge',
    'delete',
  ]);
  if (blocked) return { error: blocked };
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  const customerId = parseRecordId(typeof args.customer_id === 'string' ? args.customer_id : null);
  if (typeof customerId !== 'string') return customerId;
  const window = parseVisitWindow(args, true);
  if ('error' in window) return window;
  let title = 'Visit';
  if ('title' in args) {
    const parsed = textField(args.title, 'title', 1, 160);
    if (typeof parsed !== 'string') return parsed;
    title = parsed;
  }
  let notes: string | null = null;
  if ('notes' in args) {
    const parsed = notesField(args.notes);
    if (typeof parsed !== 'string') return parsed;
    notes = parsed;
  }
  return {
    idempotencyKey,
    customerId,
    title,
    notes,
    startsAt: window.startsAt,
    endsAt: window.endsAt,
  };
}

export function visitInsertRow(
  actor: McpActor,
  input: CreateVisitInput,
): {
  tenant_id: string;
  customer_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  status: 'scheduled';
  visit_purpose: 'service';
  notes: string | null;
  staffing_status: 'needs_staffing';
} {
  return {
    tenant_id: actor.tenantId,
    customer_id: input.customerId,
    title: input.title,
    starts_at: input.startsAt,
    ends_at: input.endsAt,
    status: 'scheduled',
    visit_purpose: 'service',
    notes: input.notes,
    staffing_status: 'needs_staffing',
  };
}

export type UpdateVisitInput = {
  visitId: string;
  idempotencyKey: string | null;
  title?: string;
  notes?: string;
  startsAt?: string;
  endsAt?: string;
};

export function parseUpdateVisit(
  args: Record<string, unknown>,
): UpdateVisitInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = rejectBlocked(args, [
    'status',
    'expected_amount_cents',
    'amount_cents',
    'assignee_user_id',
    'customer_id',
    'quote_id',
    'invoice_id',
    'charge',
    'delete',
  ]);
  if (blocked) return { error: blocked };
  const visitId = parseRecordId(typeof args.visit_id === 'string' ? args.visit_id : null);
  if (typeof visitId !== 'string') return visitId;
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, false);
  if (idempotencyKey && typeof idempotencyKey !== 'string') return idempotencyKey;
  const patch: UpdateVisitInput = { visitId, idempotencyKey };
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
  if ('starts_at' in args || 'ends_at' in args) {
    const window = parseVisitWindow(args, true);
    if ('error' in window) return window;
    patch.startsAt = window.startsAt;
    patch.endsAt = window.endsAt;
  }
  if (!patch.title && !patch.notes && !patch.startsAt) {
    return { error: 'Provide a title, notes, or a new start and end.' };
  }
  return patch;
}

function parseVisitWindow(
  args: Record<string, unknown>,
  required: boolean,
): { startsAt: string; endsAt: string } | { error: string } {
  if (!required && !('starts_at' in args) && !('ends_at' in args)) {
    return { error: 'Provide both a start and an end.' };
  }
  if (typeof args.starts_at !== 'string' || typeof args.ends_at !== 'string') {
    return { error: 'Provide both a start and an end as ISO-8601 times.' };
  }
  const starts = new Date(args.starts_at);
  const ends = new Date(args.ends_at);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime())) {
    return { error: 'Use an ISO-8601 start and end.' };
  }
  if (ends.getTime() <= starts.getTime()) return { error: 'The end must be after the start.' };
  if (ends.getTime() - starts.getTime() > MAX_VISIT_MS) {
    return { error: 'A visit can be at most 7 days long.' };
  }
  return { startsAt: starts.toISOString(), endsAt: ends.toISOString() };
}

export type QuoteLineInput = { label: string; amountCents: number };

export type CreateQuoteInput = {
  idempotencyKey: string;
  customerId: string;
  title: string;
  notes: string | null;
  internalNotes: string | null;
  lines: QuoteLineInput[];
  amountCents: number;
};

export function parseCreateQuote(
  args: Record<string, unknown>,
): CreateQuoteInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = rejectBlocked(args, ['status', 'send', 'charge', 'delete', 'invoice_id']);
  if (blocked) return { error: blocked };
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, true);
  if (typeof idempotencyKey !== 'string')
    return idempotencyKey ?? { error: 'idempotency_key is required.' };
  const customerId = parseRecordId(typeof args.customer_id === 'string' ? args.customer_id : null);
  if (typeof customerId !== 'string') return customerId;
  const title = textField(args.title, 'title', 1, 160);
  if (typeof title !== 'string') return title;
  let notes: string | null = null;
  if ('notes' in args) {
    const parsed = notesField(args.notes);
    if (typeof parsed !== 'string') return parsed;
    notes = parsed;
  }
  let internalNotes: string | null = null;
  if ('internal_notes' in args) {
    const parsed = notesField(args.internal_notes);
    if (typeof parsed !== 'string') return parsed;
    internalNotes = parsed;
  }
  const lines = parseQuoteLines(args.lines);
  if ('error' in lines) return lines;
  const amountCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
  return { idempotencyKey, customerId, title, notes, internalNotes, lines, amountCents };
}

function parseQuoteLines(value: unknown): QuoteLineInput[] | { error: string } {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) {
    return { error: 'lines must be 1 to 20 services.' };
  }
  const lines: QuoteLineInput[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: 'Each line needs a label and amount_cents.' };
    }
    const record = item as Record<string, unknown>;
    const label = textField(record.label, 'label', 1, 120);
    if (typeof label !== 'string') return label;
    const amount = record.amount_cents;
    if (
      typeof amount !== 'number' ||
      !Number.isInteger(amount) ||
      amount < 0 ||
      amount > MAX_CENTS
    ) {
      return { error: 'amount_cents must be a whole number from 0 to 10000000.' };
    }
    lines.push({ label, amountCents: amount });
  }
  return lines;
}

export type UpdateQuoteInput = {
  quoteId: string;
  idempotencyKey: string | null;
  title?: string;
  notes?: string;
  internalNotes?: string;
};

export function parseUpdateQuote(
  args: Record<string, unknown>,
): UpdateQuoteInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const blocked = rejectBlocked(args, [
    'status',
    'amount_cents',
    'lines',
    'customer_id',
    'send',
    'charge',
    'delete',
  ]);
  if (blocked) return { error: blocked };
  const quoteId = parseRecordId(typeof args.quote_id === 'string' ? args.quote_id : null);
  if (typeof quoteId !== 'string') return quoteId;
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, false);
  if (idempotencyKey && typeof idempotencyKey !== 'string') return idempotencyKey;
  const patch: UpdateQuoteInput = { quoteId, idempotencyKey };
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
  if ('internal_notes' in args) {
    const notes = notesField(args.internal_notes);
    if (typeof notes !== 'string') return notes;
    patch.internalNotes = notes;
  }
  if (!patch.title && !patch.notes && !patch.internalNotes) {
    return { error: 'Provide a title, notes, or internal notes to update.' };
  }
  return patch;
}
