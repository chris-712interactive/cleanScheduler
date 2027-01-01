import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/billing/foundingOffer', () => ({
  loadFoundingOffer: async () => ({
    schemaMissing: false,
    offer: { first_paid_at: null, free_ends_at: '2027-02-01T00:00:00.000Z' },
  }),
}));

import {
  findFoundingCardReservation,
  guardFoundingCardPayment,
} from '@/lib/billing/foundingCardSafeguards';

function adminWith(options: {
  rpc?: unknown;
  rows?: Record<string, Record<string, unknown> | null>;
}) {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const api = {
        select() {
          return api;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return api;
        },
        in() {
          return api;
        },
        order() {
          return api;
        },
        limit() {
          return api;
        },
        maybeSingle: async () => {
          if (table === 'founding_card_controls') {
            return {
              data: { state: 'enabled', verified_at: '2027-01-02T00:00:00.000Z' },
              error: null,
            };
          }
          if (filters.attempt_key) {
            return { data: options.rows?.[String(filters.attempt_key)] ?? null, error: null };
          }
          if (filters.stripe_id) {
            return { data: options.rows?.[String(filters.stripe_id)] ?? null, error: null };
          }
          if (filters.invoice_id) {
            return { data: options.rows?.invoice ?? null, error: null };
          }
          return { data: null, error: null };
        },
      };
      return api;
    },
    rpc: async () => ({ data: options.rpc ?? { ok: true, reused: true }, error: null }),
  };
}

describe('founding reservation reuse and lookup', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the reused hold key instead of the capture attempt key', async () => {
    const result = await guardFoundingCardPayment(
      adminWith({
        rows: {
          'booking-checkout-booking-1-12000': {
            attempt_key: 'booking-checkout-booking-1-12000',
            status: 'open',
            ip_hash: null,
            office_started: true,
            invoice_id: null,
          },
        },
      }) as never,
      {
        tenantId: 'tenant-1',
        amountCents: 9000,
        officeStarted: true,
        kind: 'booking_capture',
        attemptKey: 'booking_capture-booking-1-9000',
        reuseKey: 'booking-checkout-booking-1-12000',
        audience: 'office',
      },
    );
    expect(result).toEqual({
      ok: true,
      founding: true,
      freeMonth: true,
      reservationKey: 'booking-checkout-booking-1-12000',
    });
  });

  it('does not fall back to the latest invoice reservation', async () => {
    const match = await findFoundingCardReservation(
      adminWith({
        rows: {
          invoice: {
            attempt_key: 'portal-pay-inv-1-5000',
            ip_hash: null,
            office_started: false,
            invoice_id: 'inv-1',
          },
        },
      }) as never,
      { tenantId: 'tenant-1' },
    );
    expect(match).toBeNull();
  });
});
