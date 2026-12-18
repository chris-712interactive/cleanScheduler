import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { recordTenantPaymentEvent } from '@/lib/audit/recordTenantPaymentEvent';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

/**
 * A capture arrived after the invoice was already settled. Record the event
 * and refund that capture. The refund uses one idempotency key per PaymentIntent
 * so a webhook retry does not refund twice.
 */
export async function refundCaptureOnSettledInvoice(input: {
  admin: Admin;
  stripe: Stripe;
  connectAccountId: string;
  tenantId: string;
  invoiceId: string;
  paymentIntentId: string;
  amountCents: number;
  source: 'checkout' | 'saved_card';
}): Promise<void> {
  console.error('[invoice-overpay]', {
    tenantId: input.tenantId,
    invoiceId: input.invoiceId,
    paymentIntentId: input.paymentIntentId,
    amountCents: input.amountCents,
    source: input.source,
  });
  await recordTenantPaymentEvent(input.admin, {
    tenantId: input.tenantId,
    invoiceId: input.invoiceId,
    action: 'payment.overpaid',
    detail: `${input.source} capture ${input.paymentIntentId} refunded because the invoice was already settled`,
  });
  await input.stripe.refunds.create(
    { payment_intent: input.paymentIntentId },
    {
      stripeAccount: input.connectAccountId,
      idempotencyKey: `invoice-overpay:${input.paymentIntentId}`,
    },
  );
}
