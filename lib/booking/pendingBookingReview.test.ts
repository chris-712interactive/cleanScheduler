import { describe, expect, it, vi } from 'vitest';
import {
  approvePendingInstantBooking,
  declineEffects,
  declinePendingInstantBooking,
} from '@/lib/booking/pendingBookingReview';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

type Update = { table: string; payload: Record<string, unknown> };

function adminFor(row: Record<string, unknown>) {
  const updates: Update[] = [];
  const deletes: string[] = [];
  const from = (table: string) => {
    const api = {
      select() {
        return api;
      },
      eq() {
        return api;
      },
      update(payload: Record<string, unknown>) {
        updates.push({ table, payload });
        return api;
      },
      delete() {
        deletes.push(table);
        return api;
      },
      maybeSingle: async () => ({ data: row, error: null }),
      then(resolve: (value: { error: null }) => void) {
        resolve({ error: null });
      },
    };
    return api;
  };
  return {
    admin: { from } as unknown as SupabaseClient<Database>,
    updates,
    deletes,
  };
}

describe('approve a pending booking', () => {
  const row = {
    id: 'booking-1',
    status: 'hold',
    review_status: 'pending_approval',
    starts_at: '2026-12-08T15:00:00.000Z',
  };

  it('attaches the customer before finalize and marks the booking approved only after the visit exists', async () => {
    const { admin, updates, deletes } = adminFor(row);
    const order: string[] = [];
    const result = await approvePendingInstantBooking(
      admin,
      { tenantId: 'tenant-1', bookingId: 'booking-1' },
      {
        attach: async () => {
          order.push('attach');
          return { customerId: 'customer-1', propertyId: 'property-1' };
        },
        finalize: async () => {
          order.push('finalize');
          return { finalized: true, visitId: 'visit-1', recurringRuleId: null };
        },
      },
    );
    expect(result).toEqual({ visitId: 'visit-1' });
    expect(order).toEqual(['attach', 'finalize']);
    expect(
      updates
        .filter((item) => item.table === 'tenant_instant_bookings')
        .map((item) => item.payload.review_status),
    ).toEqual(['pending_approval', 'approved']);
    expect(deletes).not.toContain('tenant_booking_slot_locks');
  });

  it('keeps the booking pending and keeps the slot lock when finalize fails', async () => {
    const { admin, updates, deletes } = adminFor(row);
    const finalize = vi.fn(async () => ({
      error: 'Could not confirm the visit.',
      code: 'other' as const,
    }));
    const result = await approvePendingInstantBooking(
      admin,
      { tenantId: 'tenant-1', bookingId: 'booking-1' },
      {
        attach: async () => ({ customerId: 'customer-1', propertyId: 'property-1' }),
        finalize,
      },
    );
    expect(result).toEqual({ error: 'Could not confirm the visit.' });
    expect(finalize).toHaveBeenCalled();
    const reviewWrites = updates.filter((item) => item.table === 'tenant_instant_bookings');
    expect(reviewWrites.some((item) => item.payload.review_status === 'approved')).toBe(false);
    expect(reviewWrites.at(-1)?.payload.review_status).toBe('pending_approval');
    expect(deletes).not.toContain('tenant_booking_slot_locks');
  });
});

describe('decline a pending booking', () => {
  it('cancels a visit, refunds a captured deposit, and releases the slot', () => {
    expect(
      declineEffects({
        visitId: 'visit-1',
        authorizationState: 'none',
        depositCents: 5000,
        paymentIntentId: 'pi_deposit',
        depositRefunded: false,
        setupIntentId: null,
      }),
    ).toEqual({
      cancelVisit: true,
      cancelAuthorization: false,
      refundDeposit: true,
      cancelSetup: false,
    });
  });

  it('voids an uncaptured hold instead of refunding it', async () => {
    const { admin, updates, deletes } = adminFor({
      id: 'booking-1',
      visit_id: null,
      authorization_state: 'authorized',
      deposit_cents: 0,
      stripe_payment_intent_id: 'pi_hold',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: { cancel: vi.fn(async () => ({})) },
      refunds: { create: vi.fn(async () => ({})) },
      setupIntents: { cancel: vi.fn(async () => ({})) },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
    });
    expect(result).toEqual({});
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith(
      'pi_hold',
      {},
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-decline-cancel-pi-booking-1',
      },
    );
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(updates.some((item) => item.table === 'tenant_scheduled_visits')).toBe(false);
    expect(updates.at(-1)?.payload).toMatchObject({
      status: 'cancelled',
      review_status: 'declined',
      authorization_state: 'cancelled',
    });
    expect(deletes).toContain('tenant_booking_slot_locks');
  });

  it('leaves the booking pending when the deposit refund fails', async () => {
    const { admin, updates, deletes } = adminFor({
      id: 'booking-1',
      visit_id: 'visit-1',
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: { cancel: vi.fn(async () => ({})) },
      refunds: { create: vi.fn(async () => Promise.reject(new Error('network'))) },
      setupIntents: { cancel: vi.fn(async () => ({})) },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
    });
    expect(result).toEqual({
      error:
        'The deposit or card hold could not be released, so this booking is still waiting. Try Decline again.',
    });
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_deposit' },
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-decline-refund-booking-1',
      },
    );
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
    expect(updates.some((item) => item.table === 'tenant_scheduled_visits')).toBe(false);
    expect(deletes).not.toContain('tenant_booking_slot_locks');
  });

  it('retries a decline with the same refund key and treats an existing refund as success', async () => {
    const { admin, updates, deletes } = adminFor({
      id: 'booking-1',
      visit_id: 'visit-1',
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: 'seti_card',
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: { cancel: vi.fn(async () => ({})) },
      refunds: {
        create: vi
          .fn()
          .mockResolvedValueOnce({ id: 're_1', object: 'refund', status: 'succeeded' })
          .mockRejectedValueOnce(
            Object.assign(new Error('Charge has already been refunded.'), {
              code: 'charge_already_refunded',
            }),
          ),
      },
      setupIntents: {
        cancel: vi
          .fn()
          .mockRejectedValueOnce(new Error('setup down'))
          .mockResolvedValueOnce({ id: 'seti_card', status: 'canceled' }),
      },
    };
    const input = {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
    };
    const first = await declinePendingInstantBooking(admin, stripe, input);
    expect(first.error).toBe(
      'The deposit or card hold could not be released, so this booking is still waiting. Try Decline again.',
    );
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
    expect(deletes).not.toContain('tenant_booking_slot_locks');

    const second = await declinePendingInstantBooking(admin, stripe, input);
    expect(second).toEqual({});
    const refundKeys = stripe.refunds.create.mock.calls.map(
      (call) => (call[1] as { idempotencyKey?: string }).idempotencyKey,
    );
    expect(refundKeys).toEqual([
      'instant-booking-decline-refund-booking-1',
      'instant-booking-decline-refund-booking-1',
    ]);
    expect(new Set(refundKeys).size).toBe(1);
    const setupKeys = stripe.setupIntents.cancel.mock.calls.map(
      (call) => (call[2] as { idempotencyKey?: string }).idempotencyKey,
    );
    expect(setupKeys).toEqual([
      'instant-booking-decline-cancel-setup-booking-1',
      'instant-booking-decline-cancel-setup-booking-1',
    ]);
    expect(updates.filter((item) => item.payload.review_status === 'declined')).toHaveLength(1);
    expect(updates.some((item) => item.table === 'tenant_scheduled_visits')).toBe(true);
    expect(deletes).toContain('tenant_booking_slot_locks');
  });

  it('leaves the booking pending when the card hold cannot be canceled', async () => {
    const { admin, updates, deletes } = adminFor({
      id: 'booking-1',
      visit_id: null,
      authorization_state: 'authorized',
      deposit_cents: 0,
      stripe_payment_intent_id: 'pi_hold',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: { cancel: vi.fn(async () => Promise.reject(new Error('stripe down'))) },
      refunds: { create: vi.fn(async () => ({})) },
      setupIntents: { cancel: vi.fn(async () => ({})) },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
    });
    expect(result.error).toMatch(/still waiting/);
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
    expect(deletes).not.toContain('tenant_booking_slot_locks');
  });

  it('treats a hold that Stripe already canceled as released', async () => {
    const { admin, updates } = adminFor({
      id: 'booking-1',
      visit_id: null,
      authorization_state: 'authorized',
      deposit_cents: 0,
      stripe_payment_intent_id: 'pi_hold',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: {
        cancel: vi.fn(async () =>
          Promise.reject(
            Object.assign(
              new Error(
                'You cannot cancel this PaymentIntent because it has a status of canceled.',
              ),
              { code: 'payment_intent_unexpected_state' },
            ),
          ),
        ),
      },
      refunds: { create: vi.fn(async () => ({})) },
      setupIntents: { cancel: vi.fn(async () => ({})) },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
    });
    expect(result).toEqual({});
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(true);
  });
});
