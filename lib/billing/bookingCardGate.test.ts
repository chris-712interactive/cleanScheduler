import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireConnect = vi.fn();
const velocity = vi.fn();
const foundingGuard = vi.fn();

vi.mock('@/lib/billing/requireConnect', () => ({
  requireConnectForOnlinePayments: (...args: unknown[]) => requireConnect(...args),
}));
vi.mock('@/lib/billing/connectPaymentVelocity', () => ({
  assertConnectPaymentVelocityAllowed: (...args: unknown[]) => velocity(...args),
}));
vi.mock('@/lib/billing/foundingCardSafeguards', () => ({
  guardFoundingCardPayment: (...args: unknown[]) => foundingGuard(...args),
}));

import { requireBookingCardCharge } from '@/lib/billing/bookingCardGate';

describe('booking hold and capture gate', () => {
  beforeEach(() => {
    requireConnect.mockReset();
    velocity.mockReset();
    foundingGuard.mockReset();
  });

  it('refuses a hold when Connect is not ready', async () => {
    requireConnect.mockResolvedValue({ ok: false, message: 'Connect required' });
    const result = await requireBookingCardCharge({} as never, {
      tenantId: 'tenant-1',
      amountCents: 12000,
      bookingId: 'booking-1',
      kind: 'booking_hold',
    });
    expect(result).toEqual({ ok: false, message: 'Connect required' });
    expect(velocity).not.toHaveBeenCalled();
  });

  it('runs the velocity check for a non-founding capture', async () => {
    requireConnect.mockResolvedValue({ ok: true, status: 'complete' });
    foundingGuard.mockResolvedValue({
      ok: true,
      founding: false,
      freeMonth: false,
      reservationKey: null,
    });
    velocity.mockResolvedValue({ ok: true });
    const result = await requireBookingCardCharge({} as never, {
      tenantId: 'tenant-1',
      amountCents: 12000,
      bookingId: 'booking-1',
      kind: 'booking_capture',
    });
    expect(result.ok).toBe(true);
    expect(velocity).toHaveBeenCalledOnce();
  });

  it('skips the old velocity check during a founding free month', async () => {
    requireConnect.mockResolvedValue({ ok: true, status: 'complete' });
    foundingGuard.mockResolvedValue({
      ok: true,
      founding: true,
      freeMonth: true,
      reservationKey: 'booking_hold-booking-1-12000',
    });
    const result = await requireBookingCardCharge({} as never, {
      tenantId: 'tenant-1',
      amountCents: 12000,
      bookingId: 'booking-1',
      kind: 'booking_hold',
    });
    expect(result).toEqual({ ok: true, reservationKey: 'booking_hold-booking-1-12000' });
    expect(velocity).not.toHaveBeenCalled();
  });
});
