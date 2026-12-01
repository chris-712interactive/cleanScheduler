import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureChargeLabel,
  cardAuthenticationNotice,
  cardDeclineNotice,
} from '@/lib/booking/bookingSafeguards';
import {
  createManualAuthorization,
  executeQuoteCapture,
  type QuoteStripe,
} from '@/lib/booking/quoteCapture';

function stripeMock() {
  const capture = vi.fn(async () => ({ id: 'pi_hold', status: 'succeeded' }));
  const create = vi.fn(async () => ({ id: 'pi_extra', status: 'succeeded' }));
  const cancel = vi.fn(async () => ({ id: 'pi_old' }));
  const stripe = {
    paymentIntents: { capture, create, cancel },
  } as unknown as QuoteStripe;
  return { stripe, capture, create };
}

const base = {
  paymentIntentId: 'pi_hold',
  paymentMethodId: 'pm_card',
  customerId: 'cus_home',
  connectAccountId: 'acct_tenant',
  currency: 'usd',
  bookingId: 'booking-1',
  tenantId: 'tenant-1',
};

describe('quote capture', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('captures only the final amount when it is inside the hold', async () => {
    const { stripe, capture, create } = stripeMock();
    const result = await executeQuoteCapture(stripe, {
      ...base,
      plan: { action: 'capture', amountCents: 9000 },
    });
    expect(result).toMatchObject({ authorizationState: 'captured', balanceDueCents: 0 });
    expect(capture).toHaveBeenCalledWith(
      'pi_hold',
      { amount_to_capture: 9000 },
      expect.objectContaining({ stripeAccount: 'acct_tenant' }),
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('captures the hold and charges the difference on the saved card', async () => {
    const { stripe, create } = stripeMock();
    const result = await executeQuoteCapture(stripe, {
      ...base,
      plan: { action: 'capture_and_extra', holdCents: 12000, extraCents: 3000 },
    });
    expect(result).toMatchObject({
      authorizationState: 'captured',
      extraPaymentIntentId: 'pi_extra',
      balanceDueCents: 0,
    });
    const params = (create.mock.calls as unknown as Array<[Record<string, unknown>]>)[0]?.[0];
    expect(params).toMatchObject({
      amount: 3000,
      customer: 'cus_home',
      payment_method: 'pm_card',
      confirm: true,
      off_session: true,
      metadata: { tenant_id: 'tenant-1', booking_id: 'booking-1' },
    });
    expect(params).not.toHaveProperty('capture_method');
  });

  it('charges only the remainder and uses the attempt idempotency key', async () => {
    const { stripe, create } = stripeMock();
    const result = await executeQuoteCapture(stripe, {
      ...base,
      plan: { action: 'charge_saved_method', amountCents: 3000 },
      idempotencyKey: 'booking-balance-booking-1-3000-attempt-2',
    });
    expect(result).toMatchObject({ authorizationState: 'captured', balanceDueCents: 0 });
    const params = (
      create.mock.calls as unknown as Array<[Record<string, unknown>, { idempotencyKey?: string }]>
    )[0];
    expect(params?.[0]).toMatchObject({ amount: 3000 });
    expect(params?.[1]?.idempotencyKey).toBe('booking-balance-booking-1-3000-attempt-2');
  });

  it('tells the office when the remainder is declined and keeps that remainder due', async () => {
    const { stripe, create } = stripeMock();
    create.mockRejectedValueOnce(
      Object.assign(new Error('Your card was declined.'), {
        type: 'StripeCardError',
        code: 'card_declined',
        decline_code: 'generic_decline',
      }),
    );
    const result = await executeQuoteCapture(stripe, {
      ...base,
      plan: { action: 'charge_saved_method', amountCents: 3000 },
      idempotencyKey: 'booking-balance-booking-1-3000-attempt-2',
    });
    expect(result).toEqual({ error: cardDeclineNotice(3000, 3000) });
    expect(result).toEqual({ error: '$30.00 was declined. $30.00 is still due.' });
    expect(
      captureChargeLabel({
        authorizationState: 'captured_extra_due',
        dueCents: 15000,
        balanceDueCents: 3000,
      }).label,
    ).toBe('Charge $30.00 still due');
  });

  it('says an off-session authentication error is not a decline', async () => {
    const { stripe, create } = stripeMock();
    create.mockRejectedValueOnce(
      Object.assign(new Error('This payment requires authentication.'), {
        type: 'StripeCardError',
        code: 'authentication_required',
        decline_code: 'authentication_required',
        payment_intent: { status: 'requires_action' },
      }),
    );
    const result = await executeQuoteCapture(stripe, {
      ...base,
      plan: { action: 'charge_saved_method', amountCents: 3000 },
      idempotencyKey: 'booking-balance-booking-1-3000-attempt-3',
    });
    expect(result).toEqual({ error: cardAuthenticationNotice(3000, 3000) });
    expect(String('error' in result ? result.error : '')).not.toMatch(/declined/);
  });

  it('says a remainder that needs authentication is not a decline', async () => {
    const { stripe, create } = stripeMock();
    create.mockResolvedValueOnce({ id: 'pi_extra', status: 'requires_action' });
    const result = await executeQuoteCapture(stripe, {
      ...base,
      plan: { action: 'charge_saved_method', amountCents: 3000 },
      idempotencyKey: 'booking-balance-booking-1-3000-attempt-2',
    });
    expect(result).toEqual({ error: cardAuthenticationNotice(3000, 3000) });
    expect(result).toEqual({
      error: '$30.00 needs customer authentication. $30.00 is still due.',
    });
    expect(String('error' in result ? result.error : '')).not.toMatch(/declined/);
  });

  it('names the declined difference after the hold is captured', async () => {
    const { stripe, create } = stripeMock();
    create.mockRejectedValueOnce(
      Object.assign(new Error('Your card was declined.'), { code: 'card_declined' }),
    );
    const result = await executeQuoteCapture(stripe, {
      ...base,
      plan: { action: 'capture_and_extra', holdCents: 12000, extraCents: 3000 },
    });
    expect(result).toMatchObject({
      authorizationState: 'captured_extra_due',
      balanceDueCents: 3000,
      error: '$30.00 was declined. $30.00 is still due.',
    });
    if (!('authorizationState' in result)) return;
    expect(
      captureChargeLabel({
        authorizationState: result.authorizationState,
        dueCents: 15000,
        balanceDueCents: result.balanceDueCents,
      }).label,
    ).toBe('Charge $30.00 still due');
  });

  it('keeps the captured hold when the extra charge fails', async () => {
    const { stripe, create } = stripeMock();
    create.mockRejectedValueOnce(new Error('card declined'));
    const result = await executeQuoteCapture(stripe, {
      ...base,
      plan: { action: 'capture_and_extra', holdCents: 12000, extraCents: 3000 },
    });
    expect(result).toMatchObject({
      authorizationState: 'captured_extra_due',
      balanceDueCents: 3000,
    });
  });

  it('creates a manual-capture authorization and does not call Stripe when outbound is suppressed', async () => {
    const { stripe, create } = stripeMock();
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    vi.stubEnv('NODE_ENV', 'test');
    const suppressed = await createManualAuthorization(stripe, {
      amountCents: 10000,
      currency: 'usd',
      customerId: 'cus_home',
      paymentMethodId: 'pm_card',
      connectAccountId: 'acct_tenant',
      bookingId: 'booking-1',
      tenantId: 'tenant-1',
    });
    expect(suppressed).toEqual({ error: 'Outbound providers are suppressed on this environment' });
    expect(create).not.toHaveBeenCalled();

    vi.unstubAllEnvs();
    create.mockResolvedValueOnce({ id: 'pi_auth', status: 'requires_capture' });
    const created = await createManualAuthorization(stripe, {
      amountCents: 10000,
      currency: 'usd',
      customerId: 'cus_home',
      paymentMethodId: 'pm_card',
      connectAccountId: 'acct_tenant',
      bookingId: 'booking-1',
      tenantId: 'tenant-1',
      nowMs: Date.parse('2026-11-01T00:00:00.000Z'),
    });
    expect(created).toMatchObject({ paymentIntentId: 'pi_auth', amountCents: 10000 });
    const lastCall = (create.mock.calls as unknown as Array<[Record<string, unknown>]>).at(-1)?.[0];
    expect(lastCall).toMatchObject({
      capture_method: 'manual',
      amount: 10000,
    });
  });
});
