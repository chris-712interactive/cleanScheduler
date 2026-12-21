import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { sendQuoteNotificationEmail } from '@/lib/tenant/quoteNotifications';
import { sendQuoteNotificationSms } from '@/lib/sms/quoteNotificationSms';
import { emitQuoteWebhookEvent } from '@/lib/integrations/emitQuoteWebhook';

type Admin = SupabaseClient<Database>;

export type QuoteNotifySentResult = {
  ok: boolean;
  emailOk: boolean;
  smsOk: boolean;
  webhookOk: boolean;
};

/** First send after a quote leaves draft. Uses the existing email, SMS, and webhook helpers. */
export async function notifyQuoteSent(
  admin: Admin,
  input: {
    tenantId: string;
    quoteId: string;
    quoteTitle: string;
    customerId: string;
    idempotencyKey?: string;
    eventId?: string;
  },
): Promise<QuoteNotifySentResult> {
  const email = await sendQuoteNotificationEmail(admin, 'quote_sent', {
    tenantId: input.tenantId,
    quoteId: input.quoteId,
    quoteTitle: input.quoteTitle,
    customerId: input.customerId,
    idempotencyKey: input.idempotencyKey,
  });
  const sms = await sendQuoteNotificationSms(admin, 'quote_sent', {
    tenantId: input.tenantId,
    quoteId: input.quoteId,
    quoteTitle: input.quoteTitle,
    customerId: input.customerId,
    idempotencyKey: input.idempotencyKey,
  });
  const webhook = await emitQuoteWebhookEvent(admin, 'quote.sent', {
    tenantId: input.tenantId,
    quoteId: input.quoteId,
    quoteTitle: input.quoteTitle,
    customerId: input.customerId,
    status: 'sent',
    eventId: input.eventId,
  });
  return {
    ok: email.ok && sms.ok && webhook.ok,
    emailOk: email.ok,
    smsOk: sms.ok,
    webhookOk: webhook.ok,
  };
}

export const QUOTE_NOTIFY_FAILED_MESSAGE =
  'The quote was marked sent, but the customer could not be notified. Use Resend quote to try again.';
