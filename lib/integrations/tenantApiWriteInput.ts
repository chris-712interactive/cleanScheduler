import { parseRecordId } from '@/lib/mcp/access';
import { sanitizeConsultationNotes } from '@/lib/visits/consultationNotes';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{8,80}$/;
const MAX_VISIT_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CENTS = 10_000_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function rejectBodyTenantId(body: Record<string, unknown>): string | null {
  if ('tenant_id' in body || 'tenantId' in body) {
    return 'The workspace comes from the API key. Do not send tenant_id.';
  }
  return null;
}

export function parseIdempotencyHeader(
  request: Request,
  required: boolean,
): string | null | { error: string } {
  const raw = request.headers.get('idempotency-key')?.trim() ?? '';
  if (!raw) {
    if (required) {
      return {
        error: 'Idempotency-Key is required and must be 8 to 80 letters, numbers, _ or -.',
      };
    }
    return null;
  }
  if (!IDEMPOTENCY_RE.test(raw)) {
    return { error: 'Idempotency-Key must be 8 to 80 letters, numbers, _ or -.' };
  }
  return raw;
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
  body: Record<string, unknown>,
  key: string,
  label: string,
  max: number,
): string | undefined | { error: string } {
  if (!(key in body) || body[key] == null || body[key] === '') return undefined;
  const parsed = textField(body[key], label, 1, max);
  if (typeof parsed !== 'string') return parsed;
  return parsed;
}

function notesField(value: unknown, label = 'notes'): string | { error: string } {
  if (typeof value !== 'string') return { error: `${label} must be text.` };
  const notes = sanitizeConsultationNotes(value);
  if (!notes) return { error: `${label} cannot be empty.` };
  return notes;
}

function parseEmail(value: unknown): string | null | { error: string } {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return { error: 'email must be text.' };
  const email = value.trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 200)
    return { error: 'email is not a valid address.' };
  return email;
}

export type CreateCustomerInput = {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  notes: string | null;
};

export function parseCreateCustomer(
  body: Record<string, unknown>,
): CreateCustomerInput | { error: string } {
  const workspace = rejectBodyTenantId(body);
  if (workspace) return { error: workspace };
  const firstName = textField(body.first_name, 'first_name', 1, 80);
  if (typeof firstName !== 'string') return firstName;
  let lastName = '';
  if ('last_name' in body && body.last_name != null && body.last_name !== '') {
    if (typeof body.last_name !== 'string') return { error: 'last_name must be text.' };
    lastName = body.last_name.trim();
    if (lastName.length > 80) return { error: 'last_name must be at most 80 characters.' };
  }
  const email = 'email' in body ? parseEmail(body.email) : null;
  if (email && typeof email === 'object') return email;
  const phone = optionalText(body, 'phone', 'phone', 40);
  if (phone && typeof phone !== 'string') return phone;
  let notes: string | null = null;
  if ('notes' in body && body.notes != null && body.notes !== '') {
    const parsed = notesField(body.notes);
    if (typeof parsed !== 'string') return parsed;
    notes = parsed;
  }
  return {
    firstName,
    lastName,
    email: typeof email === 'string' ? email : null,
    phone: phone ?? null,
    notes,
  };
}

export type UpdateCustomerInput = {
  firstName?: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  notes?: string;
};

export function parseUpdateCustomer(
  body: Record<string, unknown>,
): UpdateCustomerInput | { error: string } {
  const workspace = rejectBodyTenantId(body);
  if (workspace) return { error: workspace };
  const patch: UpdateCustomerInput = {};
  if ('first_name' in body) {
    const firstName = textField(body.first_name, 'first_name', 1, 80);
    if (typeof firstName !== 'string') return firstName;
    patch.firstName = firstName;
  }
  if ('last_name' in body) {
    if (typeof body.last_name !== 'string' || body.last_name.trim().length > 80) {
      return { error: 'last_name must be text of at most 80 characters.' };
    }
    patch.lastName = body.last_name.trim();
  }
  if ('email' in body) {
    const email = parseEmail(body.email);
    if (email && typeof email === 'object') return email;
    patch.email = typeof email === 'string' ? email : null;
  }
  if ('phone' in body) {
    if (body.phone == null || body.phone === '') {
      patch.phone = null;
    } else {
      const phone = textField(body.phone, 'phone', 1, 40);
      if (typeof phone !== 'string') return phone;
      patch.phone = phone;
    }
  }
  if ('notes' in body) {
    const notes = notesField(body.notes);
    if (typeof notes !== 'string') return notes;
    patch.notes = notes;
  }
  if (
    patch.firstName == null &&
    patch.lastName == null &&
    patch.email === undefined &&
    patch.phone === undefined &&
    patch.notes == null
  ) {
    return { error: 'Provide a name, email, phone, or notes to update.' };
  }
  return patch;
}

function parseVisitWindow(
  body: Record<string, unknown>,
): { startsAt: string; endsAt: string } | { error: string } {
  if (typeof body.starts_at !== 'string' || typeof body.ends_at !== 'string') {
    return { error: 'Provide both a start and an end as ISO-8601 times.' };
  }
  const starts = new Date(body.starts_at);
  const ends = new Date(body.ends_at);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime())) {
    return { error: 'Use an ISO-8601 start and end.' };
  }
  if (ends.getTime() <= starts.getTime()) return { error: 'The end must be after the start.' };
  if (ends.getTime() - starts.getTime() > MAX_VISIT_MS) {
    return { error: 'A visit can be at most 7 days long.' };
  }
  return { startsAt: starts.toISOString(), endsAt: ends.toISOString() };
}

export type CreateVisitInput = {
  customerId: string;
  title: string;
  notes: string | null;
  startsAt: string;
  endsAt: string;
};

export function parseCreateVisit(
  body: Record<string, unknown>,
): CreateVisitInput | { error: string } {
  const workspace = rejectBodyTenantId(body);
  if (workspace) return { error: workspace };
  if ('status' in body)
    return { error: 'Create a scheduled visit. Cancel it with the cancel path.' };
  const customerId = parseRecordId(typeof body.customer_id === 'string' ? body.customer_id : null);
  if (typeof customerId !== 'string') return customerId;
  const window = parseVisitWindow(body);
  if ('error' in window) return window;
  let title = 'Visit';
  if ('title' in body) {
    const parsed = textField(body.title, 'title', 1, 160);
    if (typeof parsed !== 'string') return parsed;
    title = parsed;
  }
  let notes: string | null = null;
  if ('notes' in body && body.notes != null && body.notes !== '') {
    const parsed = notesField(body.notes);
    if (typeof parsed !== 'string') return parsed;
    notes = parsed;
  }
  return { customerId, title, notes, startsAt: window.startsAt, endsAt: window.endsAt };
}

export type UpdateVisitInput = {
  title?: string;
  notes?: string;
  startsAt?: string;
  endsAt?: string;
};

export function parseUpdateVisit(
  body: Record<string, unknown>,
): UpdateVisitInput | { error: string } {
  const workspace = rejectBodyTenantId(body);
  if (workspace) return { error: workspace };
  if ('status' in body) return { error: 'Cancel a visit with POST /visits/{id}/cancel.' };
  if ('customer_id' in body) return { error: 'A visit stays on the customer it was created for.' };
  const patch: UpdateVisitInput = {};
  if ('title' in body) {
    const title = textField(body.title, 'title', 1, 160);
    if (typeof title !== 'string') return title;
    patch.title = title;
  }
  if ('notes' in body) {
    const notes = notesField(body.notes);
    if (typeof notes !== 'string') return notes;
    patch.notes = notes;
  }
  if ('starts_at' in body || 'ends_at' in body) {
    const window = parseVisitWindow(body);
    if ('error' in window) return window;
    patch.startsAt = window.startsAt;
    patch.endsAt = window.endsAt;
  }
  if (!patch.title && !patch.notes && !patch.startsAt) {
    return { error: 'Provide a title, notes, or a new start and end.' };
  }
  return patch;
}

export type CancelVisitInput = {
  coverageParty: 'company' | 'customer' | null;
};

export function parseCancelVisit(
  body: Record<string, unknown>,
): CancelVisitInput | { error: string } {
  const workspace = rejectBodyTenantId(body);
  if (workspace) return { error: workspace };
  let coverageParty: 'company' | 'customer' | null = null;
  if ('coverage_party' in body && body.coverage_party != null && body.coverage_party !== '') {
    if (body.coverage_party !== 'company' && body.coverage_party !== 'customer') {
      return { error: 'coverage_party must be company or customer.' };
    }
    coverageParty = body.coverage_party;
  }
  return { coverageParty };
}

export type QuoteLineInput = { label: string; amountCents: number };

export type CreateQuoteInput = {
  customerId: string;
  title: string;
  notes: string | null;
  internalNotes: string | null;
  lines: QuoteLineInput[];
  amountCents: number;
};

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

export function parseCreateQuote(
  body: Record<string, unknown>,
): CreateQuoteInput | { error: string } {
  const workspace = rejectBodyTenantId(body);
  if (workspace) return { error: workspace };
  if ('status' in body || 'send' in body) {
    return { error: 'Quotes are created as drafts. Send them from the office.' };
  }
  const customerId = parseRecordId(typeof body.customer_id === 'string' ? body.customer_id : null);
  if (typeof customerId !== 'string') return customerId;
  const title = textField(body.title, 'title', 1, 160);
  if (typeof title !== 'string') return title;
  let notes: string | null = null;
  if ('notes' in body && body.notes != null && body.notes !== '') {
    const parsed = notesField(body.notes);
    if (typeof parsed !== 'string') return parsed;
    notes = parsed;
  }
  let internalNotes: string | null = null;
  if ('internal_notes' in body && body.internal_notes != null && body.internal_notes !== '') {
    const parsed = notesField(body.internal_notes, 'internal_notes');
    if (typeof parsed !== 'string') return parsed;
    internalNotes = parsed;
  }
  const lines = parseQuoteLines(body.lines);
  if ('error' in lines) return lines;
  const amountCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
  return { customerId, title, notes, internalNotes, lines, amountCents };
}

export type UpdateQuoteInput = {
  title?: string;
  notes?: string;
  internalNotes?: string;
};

export function parseUpdateQuote(
  body: Record<string, unknown>,
): UpdateQuoteInput | { error: string } {
  const workspace = rejectBodyTenantId(body);
  if (workspace) return { error: workspace };
  if ('status' in body || 'send' in body || 'lines' in body || 'customer_id' in body) {
    return { error: 'Draft quotes can change title, notes, or internal notes here.' };
  }
  const patch: UpdateQuoteInput = {};
  if ('title' in body) {
    const title = textField(body.title, 'title', 1, 160);
    if (typeof title !== 'string') return title;
    patch.title = title;
  }
  if ('notes' in body) {
    const notes = notesField(body.notes);
    if (typeof notes !== 'string') return notes;
    patch.notes = notes;
  }
  if ('internal_notes' in body) {
    const notes = notesField(body.internal_notes, 'internal_notes');
    if (typeof notes !== 'string') return notes;
    patch.internalNotes = notes;
  }
  if (!patch.title && !patch.notes && !patch.internalNotes) {
    return { error: 'Provide a title, notes, or internal notes to update.' };
  }
  return patch;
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
  customerId: string;
  title: string;
  amountCents: number;
  notes: string | null;
  dueDate: string | null;
  propertyId: string | null;
  quoteId: string | null;
};

export function parseCreateInvoice(
  body: Record<string, unknown>,
): CreateInvoiceInput | { error: string } {
  const workspace = rejectBodyTenantId(body);
  if (workspace) return { error: workspace };
  if ('status' in body || 'send' in body || 'charge' in body) {
    return { error: 'Invoices are created as drafts. Send or charge them from the office.' };
  }
  const customerId = parseRecordId(typeof body.customer_id === 'string' ? body.customer_id : null);
  if (typeof customerId !== 'string') return customerId;
  let title = 'Invoice';
  if ('title' in body) {
    const parsed = textField(body.title, 'title', 1, 160);
    if (typeof parsed !== 'string') return parsed;
    title = parsed;
  }
  const amountCents = parseAmountCents(body.amount_cents);
  if (typeof amountCents !== 'number') return amountCents;
  let notes: string | null = null;
  if ('notes' in body && body.notes != null && body.notes !== '') {
    const parsed = notesField(body.notes);
    if (typeof parsed !== 'string') return parsed;
    notes = parsed;
  }
  let dueDate: string | null = null;
  if ('due_date' in body && body.due_date != null && body.due_date !== '') {
    const parsed = parseDueDate(body.due_date);
    if (typeof parsed !== 'string') return parsed;
    dueDate = parsed;
  }
  let propertyId: string | null = null;
  if ('property_id' in body && body.property_id != null && body.property_id !== '') {
    const parsed = parseRecordId(typeof body.property_id === 'string' ? body.property_id : null);
    if (typeof parsed !== 'string') return parsed;
    propertyId = parsed;
  }
  let quoteId: string | null = null;
  if ('quote_id' in body && body.quote_id != null && body.quote_id !== '') {
    const parsed = parseRecordId(typeof body.quote_id === 'string' ? body.quote_id : null);
    if (typeof parsed !== 'string') return parsed;
    quoteId = parsed;
  }
  return { customerId, title, amountCents, notes, dueDate, propertyId, quoteId };
}

export type UpdateInvoiceInput = {
  title?: string;
  notes?: string;
  dueDate?: string;
};

export function parseUpdateInvoice(
  body: Record<string, unknown>,
): UpdateInvoiceInput | { error: string } {
  const workspace = rejectBodyTenantId(body);
  if (workspace) return { error: workspace };
  if ('status' in body || 'send' in body || 'charge' in body || 'amount_cents' in body) {
    return { error: 'Draft invoices can change title, notes, or due date here.' };
  }
  const patch: UpdateInvoiceInput = {};
  if ('title' in body) {
    const title = textField(body.title, 'title', 1, 160);
    if (typeof title !== 'string') return title;
    patch.title = title;
  }
  if ('notes' in body) {
    const notes = notesField(body.notes);
    if (typeof notes !== 'string') return notes;
    patch.notes = notes;
  }
  if ('due_date' in body) {
    const dueDate = parseDueDate(body.due_date);
    if (typeof dueDate !== 'string') return dueDate;
    patch.dueDate = dueDate;
  }
  if (!patch.title && !patch.notes && !patch.dueDate) {
    return { error: 'Provide a title, notes, or due date to update.' };
  }
  return patch;
}
