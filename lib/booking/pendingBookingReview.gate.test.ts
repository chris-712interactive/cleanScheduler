import { describe, expect, it, vi } from 'vitest';

const gate = vi.fn();

vi.mock('@/lib/billing/bookingCardGate', () => ({
  requireBookingCardCharge: (...args: unknown[]) => gate(...args),
}));

import { captureInstantBookingCharge } from '@/lib/booking/pendingBookingReview';

describe('booking capture gate skip', () => {
  it('does not run the card gate when nothing is due', async () => {
    gate.mockReset();
    const stripe = {
      paymentIntents: { create: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), list: vi.fn() },
    };
    const result = await captureInstantBookingCharge({} as never, stripe as never, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      reviewStatus: 'approved',
      heldPaymentIntentId: null,
      paymentMethodId: null,
      customerId: null,
      connectAccountId: 'acct_1',
      currency: 'usd',
      plan: { action: 'nothing_due' },
      adjustedAmountCents: 0,
      attemptKey: 'attempt-1',
    });
    expect(gate).not.toHaveBeenCalled();
    expect(result.result).toEqual({ error: 'Nothing to capture for this booking.' });
  });

  it('tags a reused hold capture and the extra charge with their own reservation keys', async () => {
    gate.mockReset();
    gate
      .mockResolvedValueOnce({ ok: true, reservationKey: 'booking-checkout-booking-1-12000' })
      .mockResolvedValueOnce({ ok: true, reservationKey: 'booking_capture-booking-1-3000' });
    const create = vi.fn(async () => ({ id: 'pi_extra', status: 'succeeded' }));
    const capture = vi.fn(async () => ({ id: 'pi_hold', status: 'succeeded' }));
    const stripe = {
      paymentIntents: { create, capture, cancel: vi.fn() },
      refunds: { create: vi.fn(), list: vi.fn() },
    };
    vi.stubEnv('OUTBOUND_SUPPRESSED', '');
    const result = await captureInstantBookingCharge({} as never, stripe as never, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      reviewStatus: 'approved',
      heldPaymentIntentId: 'pi_hold',
      paymentMethodId: 'pm_card',
      customerId: 'cus_home',
      connectAccountId: 'acct_1',
      currency: 'usd',
      plan: { action: 'capture_and_extra', holdCents: 12000, extraCents: 3000 },
      adjustedAmountCents: 15000,
      attemptKey: 'attempt-1',
    });
    expect(result.result).toMatchObject({ authorizationState: 'captured' });
    expect(gate).toHaveBeenNthCalledWith(
      1,
      {},
      expect.objectContaining({ collapseHoldDuplicate: true }),
    );
    expect(gate).toHaveBeenNthCalledWith(2, {}, expect.objectContaining({ skipHoldReuse: true }));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          founding_card_attempt_key: 'booking_capture-booking-1-3000',
        }),
      }),
      expect.anything(),
    );
    vi.unstubAllEnvs();
  });

  it('does not collapse a hold when retrying a remaining balance', async () => {
    gate.mockReset();
    gate.mockResolvedValue({ ok: true, reservationKey: 'booking_capture-booking-1-3000' });
    const create = vi.fn(async () => ({ id: 'pi_extra', status: 'succeeded' }));
    const stripe = {
      paymentIntents: { create, capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), list: vi.fn() },
    };
    vi.stubEnv('OUTBOUND_SUPPRESSED', '');
    await captureInstantBookingCharge({} as never, stripe as never, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      reviewStatus: 'approved',
      heldPaymentIntentId: 'pi_hold',
      paymentMethodId: 'pm_card',
      customerId: 'cus_home',
      connectAccountId: 'acct_1',
      currency: 'usd',
      plan: { action: 'charge_saved_method', amountCents: 3000 },
      adjustedAmountCents: 15000,
      attemptKey: 'attempt-1',
    });
    expect(gate).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ collapseHoldDuplicate: false, amountCents: 3000 }),
    );
    vi.unstubAllEnvs();
  });
});
