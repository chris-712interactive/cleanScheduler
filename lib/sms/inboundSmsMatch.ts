import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';

const INBOUND_CHANNELS = new Set(['sms', 'mms', 'whatsapp', 'rcs']);

export type InboundSmsChannel = 'sms' | 'mms' | 'whatsapp' | 'rcs';

export type ParsedInboundSms = {
  messageId: string;
  contactPhone: string;
  tenantNumber: string;
  text: string;
  channel: InboundSmsChannel;
  occurredAt: string;
  envelopeTimestamp: string | null;
};

export type ParsedSmsConsent = {
  contactPhone: string;
  tenantNumber: string | null;
  optedOut: boolean;
  envelopeTimestamp: string;
  messageId: string | null;
};

export type SmsCustomerPhone = {
  tenantId: string;
  customerId: string;
  phone: string | null;
};

export type SmsInboundNumber = {
  tenantId: string;
  phoneE164: string;
};

export type SmsInboundMatch =
  | { status: 'no_tenant' }
  | {
      status: 'matched';
      tenantId: string;
      customerId: string;
      contactPhone: string;
      tenantNumber: string;
    }
  | {
      status: 'unmatched';
      tenantId: string;
      contactPhone: string;
      tenantNumber: string;
    };

type Envelope = {
  field?: unknown;
  event?: unknown;
  sub_type?: unknown;
  timestamp?: unknown;
  payload?: Record<string, unknown> | null;
};

export function parseSentInboundMessage(raw: unknown): ParsedInboundSms | null {
  const event = asEnvelope(raw);
  if (!event || event.field !== 'message') return null;
  if (event.event !== 'message.received' && event.sub_type !== 'message.received') return null;

  const payload = event.payload;
  if (!payload) return null;

  const messageId = stringValue(payload.message_id);
  const contactPhone = normalizePhoneToE164(stringValue(payload.inbound_number) ?? '');
  const tenantNumber = normalizePhoneToE164(stringValue(payload.outbound_number) ?? '');
  const channel = stringValue(payload.channel);
  if (!messageId || !contactPhone || !tenantNumber || !channel || !INBOUND_CHANNELS.has(channel)) {
    return null;
  }

  const text = payload.text == null ? '' : stringValue(payload.text);
  if (text == null) return null;

  const receivedAt = stringValue(payload.received_at);
  const envelopeTimestamp = isoOrNull(event.timestamp);
  const occurredAt = isoOrNull(receivedAt) ?? envelopeTimestamp ?? new Date().toISOString();

  return {
    messageId,
    contactPhone,
    tenantNumber,
    text: text.slice(0, 2000),
    channel: channel as InboundSmsChannel,
    occurredAt,
    envelopeTimestamp,
  };
}

/**
 * contact.opt_out and contact.opt_in.
 * https://docs.sent.dm/start/webhooks/event-types
 * `from` is the contact. `to` is the provisioned number and may be null.
 */
export function parseSentConsentEvent(raw: unknown): ParsedSmsConsent | null {
  const event = asEnvelope(raw);
  if (!event || event.field !== 'contact') return null;
  if (event.event !== 'contact.opt_out' && event.event !== 'contact.opt_in') return null;

  const payload = event.payload;
  if (!payload) return null;

  const contactPhone = normalizePhoneToE164(stringValue(payload.from) ?? '');
  const envelopeTimestamp = isoOrNull(event.timestamp);
  if (!contactPhone || !envelopeTimestamp) return null;

  const toRaw = payload.to;
  const tenantNumber = toRaw == null ? null : normalizePhoneToE164(stringValue(toRaw) ?? '');
  if (toRaw != null && !tenantNumber) return null;

  const optedOut =
    typeof payload.opt_out === 'boolean' ? payload.opt_out : event.event === 'contact.opt_out';

  return {
    contactPhone,
    tenantNumber,
    optedOut,
    envelopeTimestamp,
    messageId: stringValue(payload.message_id),
  };
}

export function phoneLookupVariants(e164: string): string[] {
  const variants = new Set<string>([e164]);
  const digits = e164.replace(/\D/g, '');
  if (digits) variants.add(digits);
  const last10 = digits.slice(-10);
  if (last10.length === 10) {
    variants.add(last10);
    variants.add(`1${last10}`);
    variants.add(`+1${last10}`);
    variants.add(`(${last10.slice(0, 3)}) ${last10.slice(3, 6)}-${last10.slice(6)}`);
    variants.add(`${last10.slice(0, 3)}-${last10.slice(3, 6)}-${last10.slice(6)}`);
    variants.add(`${last10.slice(0, 3)}.${last10.slice(3, 6)}.${last10.slice(6)}`);
  }
  return [...variants];
}

/**
 * The business number picks the workspace. The contact number matches a customer
 * only inside that workspace, and only when exactly one customer normalizes to it.
 */
export function matchSmsInbound(input: {
  contactPhone: string;
  tenantNumber: string;
  inboundNumbers: readonly SmsInboundNumber[];
  customers: readonly SmsCustomerPhone[];
}): SmsInboundMatch {
  const tenantNumber = normalizePhoneToE164(input.tenantNumber);
  const contactPhone = normalizePhoneToE164(input.contactPhone);
  if (!tenantNumber || !contactPhone) return { status: 'no_tenant' };

  const tenantIds = new Set<string>();
  for (const row of input.inboundNumbers) {
    if (normalizePhoneToE164(row.phoneE164) === tenantNumber) {
      tenantIds.add(row.tenantId);
    }
  }
  if (tenantIds.size !== 1) return { status: 'no_tenant' };
  const tenantId = [...tenantIds][0]!;

  const customerIds = new Set<string>();
  for (const customer of input.customers) {
    if (customer.tenantId !== tenantId) continue;
    if (normalizePhoneToE164(customer.phone ?? '') !== contactPhone) continue;
    customerIds.add(customer.customerId);
  }

  if (customerIds.size !== 1) {
    return { status: 'unmatched', tenantId, contactPhone, tenantNumber };
  }

  return {
    status: 'matched',
    tenantId,
    customerId: [...customerIds][0]!,
    contactPhone,
    tenantNumber,
  };
}

function asEnvelope(raw: unknown): Envelope | null {
  if (!raw || typeof raw !== 'object') return null;
  return raw as Envelope;
}

function stringValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function isoOrNull(value: unknown): string | null {
  const raw = stringValue(value);
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}
