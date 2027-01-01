import {
  parseConnectApplicationFeeBps,
  paymentIntentApplicationFeeAmountCents,
} from '@/lib/billing/connectApplicationFee';
import {
  CARD_AUTHORIZATION_LIFETIME_MS,
  cardAuthenticationNotice,
  cardDeclineNotice,
  type QuoteCapturePlan,
} from '@/lib/booking/bookingSafeguards';
import { isOutboundSuppressed, OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';

type StripeAccount = { stripeAccount: string; idempotencyKey?: string };

export type QuoteStripe = {
  paymentIntents: {
    capture: (
      id: string,
      params: { amount_to_capture: number },
      options: StripeAccount,
    ) => Promise<{ id: string; status: string }>;
    create: (
      params: Record<string, unknown>,
      options: StripeAccount,
    ) => Promise<{ id: string; status: string }>;
    cancel: (id: string, params: Record<string, never>, options: StripeAccount) => Promise<unknown>;
  };
};

export type CaptureResult = {
  authorizationState: 'captured' | 'captured_extra_due';
  extraPaymentIntentId: string | null;
  balanceDueCents: number;
  error?: string;
};

function needsCustomerAuthentication(error: unknown): boolean {
  if (typeof error !== 'object' || error == null) return false;
  const record = error as {
    code?: unknown;
    decline_code?: unknown;
    payment_intent?: { status?: unknown };
  };
  if (
    record.code === 'authentication_required' ||
    record.decline_code === 'authentication_required'
  ) {
    return true;
  }
  return record.payment_intent?.status === 'requires_action';
}

function isCardDeclined(error: unknown): boolean {
  if (needsCustomerAuthentication(error)) return false;
  if (typeof error !== 'object' || error == null) return false;
  const record = error as { code?: unknown; type?: unknown; decline_code?: unknown };
  if (record.code === 'card_declined') return true;
  if (typeof record.decline_code === 'string' && record.decline_code.length > 0) return true;
  return record.type === 'StripeCardError' || record.type === 'card_error';
}

function unfinishedCharge(status: string): boolean {
  return status === 'requires_payment_method' || status === 'canceled';
}

/** Null when the status is not a terminal card failure the office should read. */
function cardStatusNotice(
  status: string,
  attemptedCents: number,
  remainderCents: number,
): string | null {
  if (status === 'requires_action') return cardAuthenticationNotice(attemptedCents, remainderCents);
  if (unfinishedCharge(status)) return cardDeclineNotice(attemptedCents, remainderCents);
  return null;
}

function fee(amountCents: number): number | undefined {
  let bps = 0;
  try {
    bps = parseConnectApplicationFeeBps();
  } catch {
    bps = 0;
  }
  return paymentIntentApplicationFeeAmountCents(amountCents, bps);
}

async function chargeSavedCard(
  stripe: QuoteStripe,
  input: {
    amountCents: number;
    currency: string;
    customerId: string;
    paymentMethodId: string;
    connectAccountId: string;
    bookingId: string;
    tenantId: string;
    idempotencyKey: string;
    manual: boolean;
    foundingAttemptKey?: string | null;
  },
): Promise<{ id: string; status: string }> {
  const applicationFee = fee(input.amountCents);
  return stripe.paymentIntents.create(
    {
      amount: input.amountCents,
      currency: input.currency.toLowerCase(),
      customer: input.customerId,
      payment_method: input.paymentMethodId,
      confirm: true,
      off_session: true,
      ...(input.manual ? { capture_method: 'manual' } : {}),
      metadata: {
        kind: input.manual ? 'instant_booking_authorization' : 'instant_booking_balance',
        tenant_id: input.tenantId,
        booking_id: input.bookingId,
        ...(input.foundingAttemptKey
          ? { founding_card_attempt_key: input.foundingAttemptKey }
          : {}),
      },
      ...(applicationFee ? { application_fee_amount: applicationFee } : {}),
    },
    { stripeAccount: input.connectAccountId, idempotencyKey: input.idempotencyKey },
  );
}

export async function executeQuoteCapture(
  stripe: QuoteStripe,
  input: {
    plan: QuoteCapturePlan;
    paymentIntentId: string | null;
    paymentMethodId: string | null;
    customerId: string | null;
    connectAccountId: string;
    currency: string;
    bookingId: string;
    tenantId: string;
    idempotencyKey?: string;
    foundingAttemptKey?: string | null;
    extraFoundingAttemptKey?: string | null;
  },
): Promise<CaptureResult | { error: string }> {
  if (isOutboundSuppressed()) return { error: OUTBOUND_SUPPRESSED_MESSAGE };
  if (input.plan.action === 'nothing_due' || input.plan.action === 'already_captured') {
    return { error: 'Nothing to capture for this booking.' };
  }
  const saved =
    input.paymentMethodId && input.customerId
      ? { paymentMethodId: input.paymentMethodId, customerId: input.customerId }
      : null;

  if (input.plan.action === 'charge_saved_method') {
    if (!saved) return { error: 'No saved card is available to charge.' };
    try {
      const created = await chargeSavedCard(stripe, {
        amountCents: input.plan.amountCents,
        currency: input.currency,
        customerId: saved.customerId,
        paymentMethodId: saved.paymentMethodId,
        connectAccountId: input.connectAccountId,
        bookingId: input.bookingId,
        tenantId: input.tenantId,
        idempotencyKey:
          input.idempotencyKey ?? `booking-charge-${input.bookingId}-${input.plan.amountCents}`,
        manual: false,
        foundingAttemptKey: input.foundingAttemptKey,
      });
      if (created.status !== 'succeeded') {
        return {
          error:
            cardStatusNotice(created.status, input.plan.amountCents, input.plan.amountCents) ??
            'The extra charge did not complete.',
        };
      }
      return {
        authorizationState: 'captured',
        extraPaymentIntentId: created.id,
        balanceDueCents: 0,
      };
    } catch (error) {
      if (needsCustomerAuthentication(error)) {
        return { error: cardAuthenticationNotice(input.plan.amountCents, input.plan.amountCents) };
      }
      if (isCardDeclined(error)) {
        return { error: cardDeclineNotice(input.plan.amountCents, input.plan.amountCents) };
      }
      return { error: 'The saved card could not be charged.' };
    }
  }

  if (!input.paymentIntentId) return { error: 'No card hold is available to capture.' };
  const holdCents = input.plan.action === 'capture' ? input.plan.amountCents : input.plan.holdCents;
  try {
    await stripe.paymentIntents.capture(
      input.paymentIntentId,
      { amount_to_capture: holdCents },
      {
        stripeAccount: input.connectAccountId,
        idempotencyKey: `booking-capture-${input.bookingId}-${holdCents}`,
      },
    );
  } catch (error) {
    if (isCardDeclined(error)) {
      const attempted = holdCents;
      const remainder =
        input.plan.action === 'capture_and_extra' ? holdCents + input.plan.extraCents : holdCents;
      return { error: cardDeclineNotice(attempted, remainder) };
    }
    return { error: 'The card hold could not be captured.' };
  }

  if (input.plan.action === 'capture') {
    return { authorizationState: 'captured', extraPaymentIntentId: null, balanceDueCents: 0 };
  }

  if (!saved) {
    return {
      authorizationState: 'captured_extra_due',
      extraPaymentIntentId: null,
      balanceDueCents: input.plan.extraCents,
      error: 'The hold was captured. The difference still needs a card.',
    };
  }
  try {
    const extra = await chargeSavedCard(stripe, {
      amountCents: input.plan.extraCents,
      currency: input.currency,
      customerId: saved.customerId,
      paymentMethodId: saved.paymentMethodId,
      connectAccountId: input.connectAccountId,
      bookingId: input.bookingId,
      tenantId: input.tenantId,
      idempotencyKey: `booking-extra-${input.bookingId}-${input.plan.extraCents}`,
      manual: false,
      foundingAttemptKey: input.extraFoundingAttemptKey ?? input.foundingAttemptKey,
    });
    if (extra.status !== 'succeeded') {
      return {
        authorizationState: 'captured_extra_due',
        extraPaymentIntentId: extra.id,
        balanceDueCents: input.plan.extraCents,
        error:
          cardStatusNotice(extra.status, input.plan.extraCents, input.plan.extraCents) ??
          'The hold was captured. The difference was not paid.',
      };
    }
    return {
      authorizationState: 'captured',
      extraPaymentIntentId: extra.id,
      balanceDueCents: 0,
    };
  } catch (error) {
    return {
      authorizationState: 'captured_extra_due',
      extraPaymentIntentId: null,
      balanceDueCents: input.plan.extraCents,
      error: needsCustomerAuthentication(error)
        ? cardAuthenticationNotice(input.plan.extraCents, input.plan.extraCents)
        : isCardDeclined(error)
          ? cardDeclineNotice(input.plan.extraCents, input.plan.extraCents)
          : 'The hold was captured. The difference was not paid.',
    };
  }
}

export async function createManualAuthorization(
  stripe: QuoteStripe,
  input: {
    amountCents: number;
    currency: string;
    customerId: string;
    paymentMethodId: string;
    connectAccountId: string;
    bookingId: string;
    tenantId: string;
    previousPaymentIntentId?: string | null;
    nowMs?: number;
    foundingAttemptKey?: string | null;
  },
): Promise<
  { paymentIntentId: string; amountCents: number; expiresAt: string } | { error: string }
> {
  if (isOutboundSuppressed()) return { error: OUTBOUND_SUPPRESSED_MESSAGE };
  if (input.amountCents <= 0) return { error: 'Nothing to authorize.' };
  if (input.previousPaymentIntentId) {
    await stripe.paymentIntents
      .cancel(input.previousPaymentIntentId, {}, { stripeAccount: input.connectAccountId })
      .catch(() => undefined);
  }
  try {
    const created = await chargeSavedCard(stripe, {
      amountCents: input.amountCents,
      currency: input.currency,
      customerId: input.customerId,
      paymentMethodId: input.paymentMethodId,
      connectAccountId: input.connectAccountId,
      bookingId: input.bookingId,
      tenantId: input.tenantId,
      idempotencyKey: `booking-auth-${input.bookingId}-${input.amountCents}`,
      manual: true,
      foundingAttemptKey: input.foundingAttemptKey,
    });
    if (created.status !== 'requires_capture') {
      return { error: 'The card authorization did not start.' };
    }
    return {
      paymentIntentId: created.id,
      amountCents: input.amountCents,
      expiresAt: new Date(
        (input.nowMs ?? Date.now()) + CARD_AUTHORIZATION_LIFETIME_MS,
      ).toISOString(),
    };
  } catch {
    return { error: 'The saved card could not be authorized.' };
  }
}
