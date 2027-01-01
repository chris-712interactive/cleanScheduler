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
});
