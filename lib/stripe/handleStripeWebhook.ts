import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { createAdminClient } from '@/lib/supabase/server';
import { getStripe } from '@/lib/stripe/server';
import {
  syncTenantFromCheckoutSession,
  syncTenantFromStripeSubscription,
} from '@/lib/billing/syncTenantPlatformSubscription';
import { processStripeWebhookEventOnce } from '@/lib/stripe/webhookIdempotency';
import { completeInstantBookingCheckout } from '@/lib/booking/instantBookingCheckout';
import {
  handleConnectAccountUpdated,
  handleTenantInvoiceCheckoutCompleted,
  handleSavedCardPaymentIntentSucceeded,
  handleSavedCardPaymentIntentFailed,
  handleSavedMethodSetupIntentSucceeded,
  handleTenantCustomerSubscriptionCheckoutCompleted,
  upsertCustomerSubscriptionFromStripe,
} from '@/lib/stripe/connectWebhookHandlers';
import { notifyTenantTrialEndingSoon } from '@/lib/billing/trialEndingNotifications';
import { backfillInvoicePaymentsForPayout } from '@/lib/stripe/backfillPayoutPayments';
import { syncCoverageGrantDispute } from '@/lib/billing/applySubscriptionCoverage';
import {
  notifyTenantDisputeOpened,
  resolveConnectTenantId,
  upsertConnectDispute,
  upsertConnectPayout,
  upsertConnectRefund,
} from '@/lib/stripe/connectChargeMirrorHandlers';
import {
  handleConnectInvoicePaid,
  handleConnectInvoicePaymentFailed,
  handleConnectInvoiceUpsert,
  handleConnectInvoiceVoided,
} from '@/lib/stripe/connectInvoiceWebhookHandlers';
import {
  constructStripeWebhookEvent,
  listStripeWebhookSecrets,
} from '@/lib/stripe/constructWebhookEvent';
import { creditTextPackPurchase, parseTextPackCredit } from '@/lib/billing/textPacks';

export async function dispatchStripeWebhookEvent(
  admin: ReturnType<typeof createAdminClient>,
  stripe: Stripe,
  event: Stripe.Event,
): Promise<void> {
  const connectAccountId = typeof event.account === 'string' ? event.account : undefined;

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session;
      if (!connectAccountId && session.metadata?.kind === 'text_pack') {
        const credit = parseTextPackCredit({
          sessionId: session.id,
          mode: session.mode,
          paymentStatus: session.payment_status,
          amountTotal: session.amount_total,
          amountSubtotal: session.amount_subtotal,
          currency: session.currency,
          metadata: session.metadata,
        });
        if (credit.action === 'credit') {
          await creditTextPackPurchase(admin, credit);
        }
        break;
      }
      if (
        session.metadata?.kind === 'instant_booking' &&
        session.metadata.booking_id &&
        session.metadata.tenant_id
      ) {
        await completeInstantBookingCheckout(admin, stripe, {
          tenantId: session.metadata.tenant_id,
          bookingId: session.metadata.booking_id,
          connectAccountId,
        }).then((result) => {
          if (!result.ok && result.retry) {
            throw new Error(result.error);
          }
        });
        break;
      }
      if (session.mode === 'payment' && session.metadata?.kind === 'tenant_invoice_pay') {
        await handleTenantInvoiceCheckoutCompleted(admin, session, {
          stripe,
          connectAccountId: connectAccountId ?? undefined,
        });
        break;
      }
      if (
        session.mode === 'subscription' &&
        session.metadata?.kind === 'tenant_customer_subscription' &&
        connectAccountId
      ) {
        await handleTenantCustomerSubscriptionCheckoutCompleted(
          admin,
          session,
          stripe,
          connectAccountId,
        );
        break;
      }
      if (session.metadata?.kind === 'tenant_customer_subscription') break;
      if (connectAccountId) break;

      const { handleFoundingCheckoutCompleted } = await import('@/lib/billing/foundingWebhook');
      const foundingHandled = await handleFoundingCheckoutCompleted(admin, stripe, session);
      if (session.mode === 'payment' && session.payment_status === 'paid') {
        const { recordCommissionFromCheckout } = await import('@/lib/commissions/recordPayment');
        await recordCommissionFromCheckout(admin, session);
      }
      if (foundingHandled) break;

      await syncTenantFromCheckoutSession(admin, stripe, session);
      break;
    }
    case 'checkout.session.async_payment_succeeded': {
      const session = event.data.object as Stripe.Checkout.Session;
      if (connectAccountId) break;
      if (session.metadata?.kind === 'text_pack') break;
      const { handleFoundingCheckoutCompleted } = await import('@/lib/billing/foundingWebhook');
      await handleFoundingCheckoutCompleted(admin, stripe, session);
      const { recordCommissionFromCheckout } = await import('@/lib/commissions/recordPayment');
      await recordCommissionFromCheckout(admin, session);
      break;
    }
    case 'account.updated': {
      const account = event.data.object as Stripe.Account;
      await handleConnectAccountUpdated(admin, account);
      break;
    }
    case 'customer.subscription.trial_will_end': {
      const subscription = event.data.object as Stripe.Subscription;
      if (!connectAccountId) {
        await notifyTenantTrialEndingSoon(admin, subscription);
      }
      break;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed': {
      const subscription = event.data.object as Stripe.Subscription;
      if (connectAccountId) {
        if (subscription.metadata?.kind === 'tenant_customer_subscription') {
          await upsertCustomerSubscriptionFromStripe(admin, subscription, connectAccountId);
        }
        break;
      }
      const { foundingMonthlyAwaitingFirstPayment, handleFoundingSubscription } =
        await import('@/lib/billing/foundingWebhook');
      const awaitingFirstFoundingPayment = await foundingMonthlyAwaitingFirstPayment(
        admin,
        subscription,
      );
      if (!awaitingFirstFoundingPayment) {
        await syncTenantFromStripeSubscription(admin, subscription);
      }
      const { saveCommissionSubscriptionSnapshot } = await import('@/lib/commissions/residuals');
      await saveCommissionSubscriptionSnapshot(admin, subscription);
      if (
        subscription.metadata?.checkout_kind === 'founding' ||
        subscription.metadata?.founding_choice
      ) {
        await handleFoundingSubscription(admin, stripe, subscription);
      }
      break;
    }
    case 'charge.refunded': {
      if (connectAccountId) break;
      const charge = event.data.object as Stripe.Charge;
      const paymentIntentId =
        typeof charge.payment_intent === 'string'
          ? charge.payment_intent
          : (charge.payment_intent?.id ?? null);
      const { handleFoundingPrepaidRefund } = await import('@/lib/billing/foundingWebhook');
      await handleFoundingPrepaidRefund(admin, {
        paymentIntentId,
        amountRefunded: charge.amount_refunded,
        amountCaptured: charge.amount_captured ?? charge.amount,
        fullyRefunded: charge.refunded,
      });
      const { handlePlatformChargeRefunded } = await import('@/lib/commissions/reversals');
      await handlePlatformChargeRefunded(admin, charge);
      break;
    }
    case 'refund.created':
    case 'refund.updated': {
      if (!connectAccountId) break;
      const refund = event.data.object as Stripe.Refund;
      await upsertConnectRefund(admin, refund, connectAccountId);
      break;
    }
    case 'charge.dispute.created':
    case 'charge.dispute.updated': {
      const dispute = event.data.object as Stripe.Dispute;
      if (!connectAccountId) {
        if (event.type === 'charge.dispute.created') {
          const { handlePlatformDisputeCreated } = await import('@/lib/commissions/reversals');
          await handlePlatformDisputeCreated(admin, dispute);
        }
        break;
      }
      await upsertConnectDispute(admin, dispute, connectAccountId);
      const disputeTenantId = await resolveConnectTenantId(admin, connectAccountId);
      if (disputeTenantId) {
        const chargeId =
          typeof dispute.charge === 'string' ? dispute.charge : (dispute.charge?.id ?? null);
        await syncCoverageGrantDispute(admin, {
          tenantId: disputeTenantId,
          stripeChargeId: chargeId,
          disputeStatus: dispute.status,
        });
      }
      if (event.type === 'charge.dispute.created') {
        const tid = await resolveConnectTenantId(admin, connectAccountId);
        if (tid) {
          await notifyTenantDisputeOpened(admin, tid, dispute);
        }
        const { handleFoundingCardDisputeOrFraud } =
          await import('@/lib/billing/foundingCardWebhooks');
        await handleFoundingCardDisputeOrFraud(admin, connectAccountId, 'dispute');
      }
      break;
    }
    case 'payout.paid':
    case 'payout.updated': {
      if (!connectAccountId) break;
      const payout = event.data.object as Stripe.Payout;
      await upsertConnectPayout(admin, payout, connectAccountId);
      if (event.type === 'payout.paid' && stripe) {
        try {
          await backfillInvoicePaymentsForPayout(admin, stripe, payout, connectAccountId);
        } catch {
          // Backfill is best-effort; payout mirror row is already stored.
        }
      }
      break;
    }
    case 'invoice.created':
    case 'invoice.finalized':
    case 'invoice.updated': {
      if (!connectAccountId) break;
      const invoice = event.data.object as Stripe.Invoice;
      await handleConnectInvoiceUpsert(admin, invoice, connectAccountId);
      break;
    }
    case 'invoice.paid': {
      const invoice = event.data.object as Stripe.Invoice;
      if (!connectAccountId) {
        const { handleFoundingInvoicePaid } = await import('@/lib/billing/foundingWebhook');
        await handleFoundingInvoicePaid(admin, invoice);
        const { recordCommissionFromInvoice } = await import('@/lib/commissions/recordPayment');
        await recordCommissionFromInvoice(admin, invoice, stripe);
        break;
      }
      await handleConnectInvoicePaid(admin, invoice, connectAccountId, { stripe });
      break;
    }
    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice;
      if (!connectAccountId) {
        const { handleFoundingInvoicePaymentFailed } =
          await import('@/lib/billing/foundingWebhook');
        await handleFoundingInvoicePaymentFailed(admin, invoice);
        break;
      }
      await handleConnectInvoicePaymentFailed(admin, invoice, connectAccountId);
      break;
    }
    case 'payment_intent.succeeded': {
      if (!connectAccountId) break;
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      if (paymentIntent.metadata?.kind === 'tenant_invoice_saved_card') {
        await handleSavedCardPaymentIntentSucceeded(admin, paymentIntent, {
          stripe,
          connectAccountId,
        });
      }
      const { handleFoundingCardPaymentSucceeded } =
        await import('@/lib/billing/foundingCardWebhooks');
      await handleFoundingCardPaymentSucceeded(admin, paymentIntent, connectAccountId);
      break;
    }
    case 'payment_intent.payment_failed': {
      if (!connectAccountId) break;
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      if (paymentIntent.metadata?.kind === 'tenant_invoice_saved_card') {
        await handleSavedCardPaymentIntentFailed(admin, paymentIntent);
      }
      const { handleFoundingCardPaymentFailed } =
        await import('@/lib/billing/foundingCardWebhooks');
      await handleFoundingCardPaymentFailed(admin, paymentIntent, connectAccountId);
      break;
    }
    case 'setup_intent.setup_failed': {
      if (!connectAccountId) break;
      const setup = event.data.object as Stripe.SetupIntent;
      const { handleFoundingCardSetupFailed } = await import('@/lib/billing/foundingCardWebhooks');
      await handleFoundingCardSetupFailed(admin, setup, connectAccountId);
      break;
    }
    case 'checkout.session.expired': {
      if (!connectAccountId) break;
      const session = event.data.object as Stripe.Checkout.Session;
      const { handleFoundingCardCheckoutExpired } =
        await import('@/lib/billing/foundingCardWebhooks');
      await handleFoundingCardCheckoutExpired(admin, session, connectAccountId);
      break;
    }
    case 'radar.early_fraud_warning.created': {
      if (!connectAccountId) break;
      const { handleFoundingCardDisputeOrFraud } =
        await import('@/lib/billing/foundingCardWebhooks');
      await handleFoundingCardDisputeOrFraud(admin, connectAccountId, 'early_fraud_warning');
      break;
    }
    case 'charge.dispute.closed': {
      if (connectAccountId) break;
      const dispute = event.data.object as Stripe.Dispute;
      const { handlePlatformDisputeClosed } = await import('@/lib/commissions/reversals');
      await handlePlatformDisputeClosed(admin, dispute);
      break;
    }
    case 'setup_intent.succeeded': {
      if (!connectAccountId) break;
      const setup = event.data.object as Stripe.SetupIntent;
      if (setup.metadata?.kind === 'saved_payment_method') {
        await handleSavedMethodSetupIntentSucceeded(admin, setup, {
          stripe,
          connectAccountId,
        });
      }
      break;
    }
    case 'invoice.voided': {
      if (!connectAccountId) break;
      const invoice = event.data.object as Stripe.Invoice;
      await handleConnectInvoiceVoided(admin, invoice, connectAccountId);
      break;
    }
    default:
      break;
  }
}

export async function handleStripeWebhook(request: Request): Promise<NextResponse> {
  const stripe = getStripe();
  if (!stripe || listStripeWebhookSecrets().length === 0) {
    return NextResponse.json({ error: 'Stripe webhook not configured' }, { status: 501 });
  }

  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: 'Missing stripe-signature' }, { status: 400 });
  }

  const rawBody = await request.text();

  let event: Stripe.Event;
  try {
    event = constructStripeWebhookEvent(stripe, rawBody, signature);
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  const admin = createAdminClient();

  try {
    await processStripeWebhookEventOnce(admin, event, async () => {
      await dispatchStripeWebhookEvent(admin, stripe, event);
    });
  } catch {
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
