import type { Database } from '@/lib/supabase/database.types';
import {
  MESSAGING_CHANNEL_LABEL,
  normalizeMessagingChannelsFromDb,
  parseMessagingChannelsFromForm,
  type MessagingChannel,
} from '@/lib/sms/sentMessagingChannels';

export type { MessagingChannel };
export {
  MESSAGING_CHANNEL_LABEL,
  normalizeMessagingChannelsFromDb,
  parseMessagingChannelsFromForm,
};

export type AcceptedQuoteScheduleMode = Database['public']['Enums']['accepted_quote_schedule_mode'];
export type TenantInvoiceExpectation = Database['public']['Enums']['tenant_invoice_expectation'];
export type TenantPaymentMethod = Database['public']['Enums']['tenant_payment_method'];

/** All values allowed in `tenant_operational_settings.allowed_customer_payment_methods`. */
export const CUSTOMER_PAYMENT_METHOD_VALUES: readonly TenantPaymentMethod[] = [
  'card',
  'cash',
  'check',
  'zelle',
  'ach',
  'other',
] as const;

export const CUSTOMER_PAYMENT_METHOD_LABEL: Record<TenantPaymentMethod, string> = {
  card: 'Card',
  cash: 'Cash',
  check: 'Check',
  zelle: 'Zelle',
  ach: 'ACH / bank transfer',
  other: 'Other',
};

export const ACCEPTED_QUOTE_SCHEDULE_MODE_LABEL: Record<AcceptedQuoteScheduleMode, string> = {
  prompt_staff: 'Team schedules manually after acceptance',
  auto_schedule: 'Automatic scheduling when customer accepts',
};

export function isTenantAutoScheduleEnabled(mode: AcceptedQuoteScheduleMode): boolean {
  return mode === 'auto_schedule';
}

export const INVOICE_EXPECTATION_LABEL: Record<TenantInvoiceExpectation, string> = {
  prepay: 'Prefer prepayment before service',
  pay_after_service: 'Bill after service is completed',
};

const METHOD_SET = new Set<string>(CUSTOMER_PAYMENT_METHOD_VALUES);

export function parseTenantPaymentMethodsFromForm(
  formData: FormData,
): TenantPaymentMethod[] | null {
  const picked: TenantPaymentMethod[] = [];
  for (const m of CUSTOMER_PAYMENT_METHOD_VALUES) {
    if (formData.get(`method_${m}`) === 'on') {
      picked.push(m);
    }
  }
  if (picked.length === 0) return null;
  return picked;
}

export function parseAcceptedQuoteScheduleMode(raw: string): AcceptedQuoteScheduleMode {
  return raw === 'auto_schedule' ? 'auto_schedule' : 'prompt_staff';
}

export function parseTenantInvoiceExpectation(raw: string): TenantInvoiceExpectation {
  return raw === 'prepay' ? 'prepay' : 'pay_after_service';
}

function ratingThreshold(raw: FormDataEntryValue | null): number {
  const text = String(raw ?? '').trim();
  if (!text) return 3;
  const value = Number.parseInt(text, 10);
  if (!Number.isFinite(value)) return 3;
  return Math.min(5, Math.max(1, value));
}

function boundedInt(raw: FormDataEntryValue | null, fallback: number, max: number): number {
  const text = String(raw ?? '').trim();
  if (!text) return fallback;
  const value = Number.parseInt(text, 10);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.min(value, max);
}

export function parseQuoteNotifyFromForm(formData: FormData) {
  return {
    email_notify_quote_sent: formData.get('email_notify_quote_sent') === 'on',
    email_notify_quote_accepted: formData.get('email_notify_quote_accepted') === 'on',
    email_notify_quote_declined: formData.get('email_notify_quote_declined') === 'on',
    sms_notify_quote_sent: formData.get('sms_notify_quote_sent') === 'on',
    sms_notify_quote_accepted: formData.get('sms_notify_quote_accepted') === 'on',
    sms_notify_quote_declined: formData.get('sms_notify_quote_declined') === 'on',
    sms_notify_visit_reminder: formData.get('sms_notify_visit_reminder') === 'on',
    email_notify_visit_reminder: formData.get('email_notify_visit_reminder') === 'on',
    email_notify_on_my_way: formData.get('email_notify_on_my_way') === 'on',
    email_notify_review_request: formData.get('email_notify_review_request') === 'on',
    email_notify_visit_summary: formData.get('email_notify_visit_summary') === 'on',
    review_request_delay_hours: boundedInt(formData.get('review_request_delay_hours'), 0, 720),
    review_request_min_days_between: boundedInt(
      formData.get('review_request_min_days_between'),
      30,
      365,
    ),
    client_ratings_enabled: formData.get('client_ratings_enabled') === 'on',
    client_rating_low_score_threshold: ratingThreshold(
      formData.get('client_rating_low_score_threshold'),
    ),
    email_notify_invoice_overdue: formData.get('email_notify_invoice_overdue') === 'on',
    sms_notify_invoice_overdue: formData.get('sms_notify_invoice_overdue') === 'on',
    email_notify_customer_message: formData.get('email_notify_customer_message') === 'on',
    email_notify_staff_reply: formData.get('email_notify_staff_reply') === 'on',
  };
}

/** @deprecated Use parseQuoteNotifyFromForm */
export function parseQuoteEmailNotifyFromForm(formData: FormData) {
  const n = parseQuoteNotifyFromForm(formData);
  return {
    email_notify_quote_sent: n.email_notify_quote_sent,
    email_notify_quote_accepted: n.email_notify_quote_accepted,
    email_notify_quote_declined: n.email_notify_quote_declined,
    sms_notify_quote_sent: n.sms_notify_quote_sent,
    sms_notify_quote_accepted: n.sms_notify_quote_accepted,
    sms_notify_quote_declined: n.sms_notify_quote_declined,
  };
}

/** Coerce DB text[] to ordered unique payment methods (invalid entries dropped). */
export function normalizePaymentMethodsFromDb(
  raw: string[] | null | undefined,
): TenantPaymentMethod[] {
  if (!raw?.length) return ['card', 'cash', 'check', 'zelle'];
  const out: TenantPaymentMethod[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    const t = String(x).trim() as TenantPaymentMethod;
    if (!METHOD_SET.has(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.length ? out : ['card', 'cash', 'check', 'zelle'];
}
