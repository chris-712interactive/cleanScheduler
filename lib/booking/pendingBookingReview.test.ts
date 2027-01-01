import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/billing/bookingCardGate', () => ({
  requireBookingCardCharge: async () => ({ ok: true, reservationKey: null }),
}));
import { shouldAttemptBookingNotification } from '@/lib/booking/bookingGuards';
import { DECLINED_BOOKING_CAPTURE_MESSAGE } from '@/lib/booking/bookingSafeguards';
import {
  REVIEW_CLAIM_TTL_MS,
  REVIEW_IN_PROGRESS_MESSAGE,
  approvePendingInstantBooking,
  captureInstantBookingCharge,
  declineEffects,
  declinePendingInstantBooking,
  depositRefundPlan,
  reviewClaimIsActive,
} from '@/lib/booking/pendingBookingReview';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

type Update = { table: string; payload: Record<string, unknown> };

function adminFor(row: Record<string, unknown>, options?: { declineMatches?: number }) {
  const updates: Update[] = [];
  const deletes: string[] = [];
  const from = (table: string) => {
    let payload: Record<string, unknown> | null = null;
    const api = {
      select() {
        return api;
      },
      eq() {
        return api;
      },
      is() {
        return api;
      },
      update(next: Record<string, unknown>) {
        payload = next;
        updates.push({ table, payload: next });
        return api;
      },
      delete() {
        deletes.push(table);
        return api;
      },
      maybeSingle: async () => ({ data: { status: 'hold', ...row }, error: null }),
      then(resolve: (value: { error: null; data: { id: string }[]; count: number }) => void) {
        const missed =
          table === 'tenant_instant_bookings' &&
          payload?.review_status === 'declined' &&
          options?.declineMatches === 0;
        resolve({
          error: null,
          data: missed ? [] : [{ id: String(row.id ?? 'booking-1') }],
          count: missed ? 0 : 1,
        });
      },
    };
    return api;
  };
  return {
    admin: {
      from,
      rpc: async () => ({
        data: {
          claimed: true,
          reason: 'claimed',
          review_claimed_at: new Date().toISOString(),
          review_claimed_by: 'decline',
        },
        error: null,
      }),
    } as unknown as SupabaseClient<Database>,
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
      refunds: { list: vi.fn(async () => ({ data: [] })), create: vi.fn(async () => ({})) },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn(async () => ({})) },
      paymentMethods: { detach: vi.fn(async () => ({})) },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(result).toEqual({});
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith(
      'pi_hold',
      {},
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-decline-cancel-pi-booking-1-attempt-1',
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
      refunds: {
        list: vi.fn(async () => ({ data: [] })),
        create: vi.fn(async () => Promise.reject(new Error('network'))),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn(async () => ({})) },
      paymentMethods: { detach: vi.fn(async () => ({})) },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(result.error).toMatch(/refund failed/i);
    expect(result.error).not.toMatch(/still processing/);
    expect(updates.some((item) => typeof item.payload.deposit_refund_failed_at === 'string')).toBe(
      true,
    );
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_deposit', amount: 5000 },
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-decline-refund-5000-booking-1-attempt-1',
      },
    );
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
    expect(updates.some((item) => item.table === 'tenant_scheduled_visits')).toBe(false);
    expect(deletes).not.toContain('tenant_booking_slot_locks');
  });

  it('retries a decline with a new key and does not refund a charge that already has a refund', async () => {
    const { admin, updates, deletes } = adminFor({
      id: 'booking-1',
      visit_id: 'visit-1',
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: 'seti_card',
      stripe_payment_method_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: { cancel: vi.fn(async () => ({})) },
      refunds: {
        list: vi
          .fn()
          .mockResolvedValueOnce({ data: [] })
          .mockResolvedValueOnce({ data: [{ id: 're_1', status: 'succeeded', amount: 5000 }] }),
        create: vi.fn(async () => ({ id: 're_1', object: 'refund', status: 'succeeded' })),
      },
      setupIntents: {
        retrieve: vi.fn(async () => ({ id: 'seti_card', status: 'requires_action' })),
        cancel: vi
          .fn()
          .mockRejectedValueOnce(new Error('setup down'))
          .mockResolvedValueOnce({ id: 'seti_card', status: 'canceled' }),
      },
      paymentMethods: { detach: vi.fn(async () => ({})) },
    };
    const first = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(first.error).toBe(
      'The deposit or card hold could not be released, so this booking is still waiting. Try Decline again.',
    );
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
    expect(deletes).not.toContain('tenant_booking_slot_locks');

    const second = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-2',
    });
    expect(second).toEqual({});
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_deposit', amount: 5000 },
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-decline-refund-5000-booking-1-attempt-1',
      },
    );
    const setupKeys = stripe.setupIntents.cancel.mock.calls.map(
      (call) => (call[2] as { idempotencyKey?: string }).idempotencyKey,
    );
    expect(setupKeys).toEqual([
      'instant-booking-decline-cancel-setup-booking-1-attempt-1',
      'instant-booking-decline-cancel-setup-booking-1-attempt-2',
    ]);
    expect(updates.filter((item) => item.payload.review_status === 'declined')).toHaveLength(1);
    expect(updates.some((item) => item.table === 'tenant_scheduled_visits')).toBe(true);
    expect(deletes).toContain('tenant_booking_slot_locks');
  });

  it('uses a new refund key after a failed refund and still accepts charge_already_refunded', async () => {
    const { admin, updates } = adminFor({
      id: 'booking-1',
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: { cancel: vi.fn(async () => ({})) },
      refunds: {
        list: vi.fn(async () => ({ data: [] })),
        create: vi
          .fn()
          .mockRejectedValueOnce(new Error('stripe 500'))
          .mockRejectedValueOnce(
            Object.assign(new Error('Charge has already been refunded.'), {
              code: 'charge_already_refunded',
            }),
          ),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const first = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(first.error).toMatch(/still waiting/);
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
    const second = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-2',
    });
    expect(second).toEqual({});
    const refundKeys = stripe.refunds.create.mock.calls.map(
      (call) => (call[1] as { idempotencyKey?: string }).idempotencyKey,
    );
    expect(refundKeys).toEqual([
      'instant-booking-decline-refund-5000-booking-1-attempt-1',
      'instant-booking-decline-refund-5000-booking-1-attempt-2',
    ]);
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
      refunds: { list: vi.fn(async () => ({ data: [] })), create: vi.fn(async () => ({})) },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn(async () => ({})) },
      paymentMethods: { detach: vi.fn(async () => ({})) },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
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
      refunds: { list: vi.fn(async () => ({ data: [] })), create: vi.fn(async () => ({})) },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn(async () => ({})) },
      paymentMethods: { detach: vi.fn(async () => ({})) },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(result).toEqual({});
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(true);
  });

  it('detaches a saved card when the setup intent already succeeded', async () => {
    const quotedHold = {
      id: 'booking-quote',
      visit_id: null,
      authorization_state: 'setup_saved',
      deposit_cents: 0,
      stripe_payment_intent_id: null,
      deposit_refunded: false,
      stripe_setup_intent_id: 'seti_quote',
      stripe_payment_method_id: 'pm_quote',
      review_status: 'pending_approval',
      recurring_rule_id: null,
    };
    const cardOnFile = {
      ...quotedHold,
      id: 'booking-card',
      authorization_state: 'none',
      stripe_setup_intent_id: 'seti_card',
      stripe_payment_method_id: null,
    };

    const quoted = adminFor(quotedHold);
    const quotedStripe = {
      paymentIntents: { cancel: vi.fn() },
      refunds: { list: vi.fn(), create: vi.fn() },
      setupIntents: {
        retrieve: vi.fn(async () => ({
          id: 'seti_quote',
          status: 'succeeded',
          payment_method: 'pm_quote',
        })),
        cancel: vi.fn(),
      },
      paymentMethods: { detach: vi.fn(async () => ({ id: 'pm_quote' })) },
    };
    const quotedResult = await declinePendingInstantBooking(quoted.admin, quotedStripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-quote',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(quotedResult).toEqual({});
    expect(quotedStripe.setupIntents.cancel).not.toHaveBeenCalled();
    expect(quotedStripe.paymentMethods.detach).toHaveBeenCalledWith(
      'pm_quote',
      {},
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-decline-detach-pm-booking-quote-attempt-1',
      },
    );

    const card = adminFor(cardOnFile);
    const cardStripe = {
      paymentIntents: { cancel: vi.fn() },
      refunds: { list: vi.fn(), create: vi.fn() },
      setupIntents: {
        retrieve: vi.fn(async () => ({
          id: 'seti_card',
          status: 'succeeded',
          payment_method: 'pm_on_file',
        })),
        cancel: vi.fn(),
      },
      paymentMethods: {
        detach: vi.fn(async () =>
          Promise.reject(
            Object.assign(new Error('No such PaymentMethod: pm_on_file'), {
              code: 'resource_missing',
            }),
          ),
        ),
      },
    };
    const cardResult = await declinePendingInstantBooking(card.admin, cardStripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-card',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-2',
    });
    expect(cardResult).toEqual({});
    expect(cardStripe.setupIntents.cancel).not.toHaveBeenCalled();
    expect(cardStripe.paymentMethods.detach).toHaveBeenCalledWith(
      'pm_on_file',
      {},
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-decline-detach-pm-booking-card-attempt-2',
      },
    );
    expect(card.updates.some((item) => item.payload.review_status === 'declined')).toBe(true);
  });

  it('leaves the booking pending while a refund is still processing', async () => {
    const { admin, updates, deletes } = adminFor({
      id: 'booking-1',
      visit_id: 'visit-1',
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: { cancel: vi.fn() },
      refunds: {
        list: vi
          .fn()
          .mockResolvedValueOnce({ data: [] })
          .mockResolvedValueOnce({ data: [{ id: 're_pending', status: 'pending' }] }),
        create: vi.fn(async () => ({ id: 're_pending', object: 'refund', status: 'pending' })),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(result).toEqual({
      error:
        'The deposit refund is still processing, so this booking is still waiting. Try Decline again after it finishes.',
    });
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
    expect(updates.some((item) => item.payload.deposit_refunded === true)).toBe(false);
    expect(updates.some((item) => typeof item.payload.deposit_refund_pending_at === 'string')).toBe(
      true,
    );
    expect(updates.some((item) => item.table === 'tenant_scheduled_visits')).toBe(false);
    expect(deletes).not.toContain('tenant_booking_slot_locks');

    const retry = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-2',
    });
    expect(retry.error).toMatch(/still processing/);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
  });

  it('does not cancel the visit or drop the lock when the decline update matches no row', async () => {
    const { admin, updates, deletes } = adminFor(
      {
        id: 'booking-1',
        visit_id: 'visit-1',
        authorization_state: 'none',
        deposit_cents: 0,
        stripe_payment_intent_id: null,
        deposit_refunded: false,
        stripe_setup_intent_id: null,
        stripe_payment_method_id: null,
        review_status: 'pending_approval',
        recurring_rule_id: 'rule-1',
      },
      { declineMatches: 0 },
    );
    const result = await declinePendingInstantBooking(admin, null, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: null,
      attemptKey: 'attempt-1',
    });
    expect(result).toEqual({ error: REVIEW_IN_PROGRESS_MESSAGE });
    expect(updates.some((item) => item.table === 'tenant_scheduled_visits')).toBe(false);
    expect(updates.some((item) => item.table === 'recurring_appointment_rules')).toBe(false);
    expect(deletes).not.toContain('tenant_booking_slot_locks');
  });

  it('does not call Stripe when Approve has already committed', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'hold',
      review_status: 'approved',
      notified_at: null,
      visit_id: 'visit-1',
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      recurring_rule_id: null,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const stripe = {
      paymentIntents: { cancel: vi.fn(async () => ({})) },
      refunds: { list: vi.fn(async () => ({ data: [] })), create: vi.fn() },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(result).toEqual({ error: 'This booking is not waiting for approval.' });
    expect(stripe.refunds.list).not.toHaveBeenCalled();
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(stripe.paymentMethods.detach).not.toHaveBeenCalled();
  });

  it('refuses approval after Decline has claimed the booking', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'hold',
      review_status: 'pending_approval',
      notified_at: null,
      starts_at: '2026-12-08T15:00:00.000Z',
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 0,
      stripe_payment_intent_id: null,
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      recurring_rule_id: null,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const finalize = vi.fn();
    const result = await declinePendingInstantBooking(admin, null, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: null,
      attemptKey: 'attempt-1',
      afterClaim: async () => {
        const approved = await approvePendingInstantBooking(
          admin,
          { tenantId: 'tenant-1', bookingId: 'booking-1' },
          { finalize },
        );
        expect(approved).toEqual({ error: REVIEW_IN_PROGRESS_MESSAGE });
        expect(finalize).not.toHaveBeenCalled();
      },
    });
    expect(result).toEqual({});
    expect(row.review_status).toBe('declined');
    expect(finalize).not.toHaveBeenCalled();
  });

  it('does not treat a refund that requires action as released', async () => {
    const { admin, updates, deletes } = adminFor({
      id: 'booking-1',
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: { cancel: vi.fn() },
      refunds: {
        list: vi.fn(async () => ({ data: [] })),
        create: vi.fn(async () => ({ object: 'refund', status: 'requires_action' })),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(result.error).toMatch(/still processing/);
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
    expect(updates.some((item) => item.payload.deposit_refunded === true)).toBe(false);
    expect(deletes).not.toContain('tenant_booking_slot_locks');
  });

  it('says a failed refund failed, not that it is still processing', async () => {
    const { admin, updates } = adminFor({
      id: 'booking-1',
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: { cancel: vi.fn() },
      refunds: {
        list: vi.fn(async () => ({ data: [] })),
        create: vi.fn(async () => ({ object: 'refund', status: 'failed' })),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(result.error).toMatch(/refund failed/i);
    expect(result.error).not.toMatch(/still processing/);
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(false);
    expect(updates.some((item) => typeof item.payload.deposit_refund_failed_at === 'string')).toBe(
      true,
    );
  });

  it('stores a failed refund and retries it once with a new idempotency key', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'hold',
      review_status: 'pending_approval',
      review_claimed_at: null,
      review_claimed_by: null,
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      deposit_refund_failed_at: null,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      recurring_rule_id: null,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const refunds: Array<{ object: string; status: string }> = [];
    const stripe = {
      paymentIntents: { cancel: vi.fn() },
      refunds: {
        list: vi.fn(async () => ({ data: refunds.filter((refund) => refund.status !== 'failed') })),
        create: vi.fn(
          async (_params: { payment_intent: string }, options: { idempotencyKey: string }) => {
            if (options.idempotencyKey.endsWith('attempt-1')) {
              refunds.push({ object: 'refund', status: 'failed' });
              return { object: 'refund', status: 'failed' };
            }
            const created = { object: 'refund', status: 'succeeded' };
            refunds.push(created);
            return created;
          },
        ),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const failed = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(failed.error).toMatch(/refund failed/i);
    expect(row.review_status).toBe('pending_approval');
    expect(row.deposit_refunded).toBe(false);
    expect(typeof row.deposit_refund_failed_at).toBe('string');
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);

    const retried = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-2',
    });
    expect(retried).toEqual({});
    expect(stripe.refunds.create).toHaveBeenCalledTimes(2);
    expect(stripe.refunds.create).toHaveBeenNthCalledWith(
      2,
      { payment_intent: 'pi_deposit', amount: 5000 },
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-decline-refund-5000-booking-1-attempt-2',
      },
    );
    expect(row.review_status).toBe('declined');
    expect(row.deposit_refunded).toBe(true);
    expect(row.deposit_refund_failed_at).toBeNull();
  });

  it('does not create a second refund when a stored failure is already refunded at Stripe', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'hold',
      review_status: 'pending_approval',
      review_claimed_at: null,
      review_claimed_by: null,
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      deposit_refund_failed_at: '2026-12-01T00:00:00.000Z',
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      recurring_rule_id: null,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const stripe = {
      paymentIntents: { cancel: vi.fn() },
      refunds: {
        list: vi.fn(async () => ({
          data: [{ id: 're_done', object: 'refund', status: 'succeeded', amount: 5000 }],
        })),
        create: vi.fn(),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-2',
    });
    expect(result).toEqual({});
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(row.deposit_refunded).toBe(true);
    expect(row.deposit_refund_failed_at).toBeNull();
    expect(row.review_status).toBe('declined');
  });

  it('takes over an expired claim after a crash and declines', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'hold',
      review_status: 'pending_approval',
      review_claimed_at: new Date(Date.now() - REVIEW_CLAIM_TTL_MS - 60_000).toISOString(),
      review_claimed_by: 'decline',
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 0,
      stripe_payment_intent_id: null,
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      recurring_rule_id: null,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const result = await declinePendingInstantBooking(admin, null, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: null,
      attemptKey: 'attempt-2',
    });
    expect(result).toEqual({});
    expect(row.review_status).toBe('declined');
    expect(row.review_claimed_at).toBeNull();
  });

  it('records a refund that Stripe already finished after a crash', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'hold',
      review_status: 'pending_approval',
      review_claimed_at: new Date(Date.now() - REVIEW_CLAIM_TTL_MS - 60_000).toISOString(),
      review_claimed_by: 'decline',
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      recurring_rule_id: null,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const stripe = {
      paymentIntents: { cancel: vi.fn() },
      refunds: {
        list: vi.fn(async () => ({
          data: [{ id: 're_1', object: 'refund', status: 'succeeded', amount: 5000 }],
        })),
        create: vi.fn(),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-2',
    });
    expect(result).toEqual({});
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(row.deposit_refunded).toBe(true);
    expect(row.review_status).toBe('declined');
  });

  it('finishes approval after finalize and sends the confirmation once', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'confirmed',
      review_status: 'pending_approval',
      review_claimed_at: new Date().toISOString(),
      review_claimed_by: 'approve',
      visit_id: 'visit-1',
      notified_at: null,
      starts_at: '2026-12-08T15:00:00.000Z',
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const finalize = vi.fn();
    const first = await approvePendingInstantBooking(
      admin,
      { tenantId: 'tenant-1', bookingId: 'booking-1' },
      { finalize },
    );
    expect(first).toEqual({ visitId: 'visit-1' });
    expect(finalize).not.toHaveBeenCalled();
    expect(row.review_status).toBe('approved');
    expect(row.review_claimed_at).toBeNull();
    expect(shouldAttemptBookingNotification({ status: 'confirmed', notifiedAt: null })).toBe(true);
    row.notified_at = '2026-12-01T00:00:00.000Z';
    const second = await approvePendingInstantBooking(
      admin,
      { tenantId: 'tenant-1', bookingId: 'booking-1' },
      { finalize },
    );
    expect(second).toEqual({ visitId: 'visit-1' });
    expect(finalize).not.toHaveBeenCalled();
    expect(
      shouldAttemptBookingNotification({
        status: 'confirmed',
        notifiedAt: row.notified_at as string,
      }),
    ).toBe(false);
  });

  it('tells a second Decline the booking is still being processed', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'hold',
      review_status: 'pending_approval',
      review_claimed_at: new Date().toISOString(),
      review_claimed_by: 'decline',
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      recurring_rule_id: null,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const stripe = {
      paymentIntents: { cancel: vi.fn() },
      refunds: { list: vi.fn(), create: vi.fn() },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-2',
    });
    expect(result).toEqual({ error: REVIEW_IN_PROGRESS_MESSAGE });
    expect(result.error).not.toMatch(/no longer waiting/);
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(row.review_status).toBe('pending_approval');
  });
});

describe('deposit refund coverage', () => {
  it('refunds only the remainder of an already-partial refund', () => {
    expect(
      depositRefundPlan({
        depositCents: 5000,
        amountReceivedCents: 5000,
        refunds: [{ object: 'refund', status: 'succeeded', amount: 1000 }],
      }),
    ).toEqual({ action: 'refund', amountCents: 4000 });
  });

  it('treats succeeded refunds that cover the deposit as finished', () => {
    expect(
      depositRefundPlan({
        depositCents: 5000,
        amountReceivedCents: 5000,
        refunds: [{ object: 'refund', status: 'succeeded', amount: 5000 }],
      }),
    ).toEqual({ action: 'covered' });
  });

  it('sums several partial refunds before charging the rest', () => {
    expect(
      depositRefundPlan({
        depositCents: 5000,
        amountReceivedCents: 5000,
        refunds: [
          { object: 'refund', status: 'succeeded', amount: 2000 },
          { object: 'refund', status: 'succeeded', amount: 1500 },
        ],
      }),
    ).toEqual({ action: 'refund', amountCents: 1500 });
    expect(
      depositRefundPlan({
        depositCents: 5000,
        amountReceivedCents: 5000,
        refunds: [
          { object: 'refund', status: 'succeeded', amount: 2000 },
          { object: 'refund', status: 'succeeded', amount: 3000 },
        ],
      }),
    ).toEqual({ action: 'covered' });
  });

  it('does not mark a partial refund declined, and sends the remainder', async () => {
    const { admin, updates } = adminFor({
      id: 'booking-1',
      visit_id: null,
      authorization_state: 'none',
      deposit_cents: 5000,
      stripe_payment_intent_id: 'pi_deposit',
      deposit_refunded: false,
      stripe_setup_intent_id: null,
      stripe_payment_method_id: null,
      review_status: 'pending_approval',
      recurring_rule_id: null,
    });
    const stripe = {
      paymentIntents: {
        cancel: vi.fn(),
        retrieve: vi.fn(async () => ({ amount_received: 5000 })),
      },
      refunds: {
        list: vi.fn(async () => ({
          data: [{ object: 'refund', status: 'succeeded', amount: 1000 }],
        })),
        create: vi.fn(async () => ({ object: 'refund', status: 'succeeded', amount: 4000 })),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-9',
    });
    expect(result).toEqual({});
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_deposit', amount: 4000 },
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-decline-refund-4000-booking-1-attempt-9',
      },
    );
    expect(updates.some((item) => item.payload.review_status === 'declined')).toBe(true);
    expect(updates.some((item) => item.payload.deposit_refund_failed_at === null)).toBe(true);
  });
});

describe('capture and decline share one claim', () => {
  it('does not charge a booking decline already finished', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'cancelled',
      review_status: 'declined',
      review_claimed_at: null,
      review_claimed_by: null,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const stripe = {
      paymentIntents: { create: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), list: vi.fn() },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await captureInstantBookingCharge(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      reviewStatus: 'declined',
      heldPaymentIntentId: null,
      paymentMethodId: 'pm_card',
      customerId: 'cus_home',
      connectAccountId: 'acct_1',
      currency: 'usd',
      plan: { action: 'charge_saved_method', amountCents: 12000 },
      adjustedAmountCents: 12000,
      attemptKey: 'attempt-1',
    });
    expect(result.result).toEqual({ error: DECLINED_BOOKING_CAPTURE_MESSAGE });
    expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
  });

  it('does not decline while capture holds the booking', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'hold',
      review_status: 'pending_approval',
      review_claimed_at: new Date().toISOString(),
      review_claimed_by: 'capture',
      visit_id: null,
      authorization_state: 'setup_saved',
      deposit_cents: 0,
      stripe_payment_intent_id: null,
      deposit_refunded: false,
      stripe_setup_intent_id: 'seti_card',
      stripe_payment_method_id: 'pm_card',
      recurring_rule_id: null,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const stripe = {
      paymentIntents: { cancel: vi.fn(), create: vi.fn() },
      refunds: { list: vi.fn(), create: vi.fn() },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await declinePendingInstantBooking(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      connectAccountId: 'acct_1',
      attemptKey: 'attempt-1',
    });
    expect(result).toEqual({ error: REVIEW_IN_PROGRESS_MESSAGE });
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
    expect(row.review_status).toBe('pending_approval');
  });

  it('refunds a saved-card charge when decline wins after Stripe', async () => {
    let row: Record<string, unknown> = {
      id: 'booking-1',
      tenant_id: 'tenant-1',
      status: 'hold',
      review_status: 'pending_approval',
      review_claimed_at: null,
      review_claimed_by: null,
      authorization_state: 'setup_saved',
      deposit_cents: 0,
    };
    const admin = liveBooking(
      () => row,
      (next) => {
        row = next;
      },
    );
    const stripe = {
      paymentIntents: {
        capture: vi.fn(),
        cancel: vi.fn(),
        create: vi.fn(async () => {
          row = {
            ...row,
            review_status: 'declined',
            status: 'cancelled',
            review_claimed_at: null,
            review_claimed_by: null,
          };
          return { id: 'pi_new', status: 'succeeded' };
        }),
      },
      refunds: {
        list: vi.fn(),
        create: vi.fn(async () => ({ object: 'refund', status: 'succeeded', amount: 12000 })),
      },
      setupIntents: { retrieve: vi.fn(), cancel: vi.fn() },
      paymentMethods: { detach: vi.fn() },
    };
    const result = await captureInstantBookingCharge(admin, stripe, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      reviewStatus: 'pending_approval',
      heldPaymentIntentId: null,
      paymentMethodId: 'pm_card',
      customerId: 'cus_home',
      connectAccountId: 'acct_1',
      currency: 'usd',
      plan: { action: 'charge_saved_method', amountCents: 12000 },
      adjustedAmountCents: 12000,
      attemptKey: 'attempt-1',
    });
    expect(stripe.paymentIntents.create).toHaveBeenCalledTimes(1);
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_new', amount: 12000 },
      {
        stripeAccount: 'acct_1',
        idempotencyKey: 'instant-booking-capture-refund-booking-1-pi_new-12000-attempt-1',
      },
    );
    expect(result.result).toEqual({ error: DECLINED_BOOKING_CAPTURE_MESSAGE });
    expect(row.authorization_state).toBe('setup_saved');
    expect(row.review_status).toBe('declined');
  });
});

function liveBooking(
  read: () => Record<string, unknown>,
  write: (next: Record<string, unknown>) => void,
) {
  const from = (table: string) => {
    const filters: { kind: 'eq' | 'is'; column: string; value: unknown }[] = [];
    let payload: Record<string, unknown> | null = null;
    const matches = () => {
      if (table !== 'tenant_instant_bookings') return true;
      const row = read();
      return filters.every((filter) => {
        const current = row[filter.column];
        if (filter.kind === 'is') {
          return filter.value == null ? current == null : current === filter.value;
        }
        return current === filter.value;
      });
    };
    const api = {
      select() {
        return api;
      },
      eq(column: string, value: unknown) {
        filters.push({ kind: 'eq', column, value });
        return api;
      },
      is(column: string, value: unknown) {
        filters.push({ kind: 'is', column, value });
        return api;
      },
      update(next: Record<string, unknown>) {
        payload = next;
        return api;
      },
      delete() {
        return api;
      },
      maybeSingle: async () => ({ data: matches() ? { ...read() } : null, error: null }),
      then(
        resolve: (value: { error: null; data: Record<string, unknown>[]; count: number }) => void,
      ) {
        if (!payload || !matches()) {
          resolve({ error: null, data: [], count: 0 });
          return;
        }
        const next = { ...read(), ...payload };
        write(next);
        resolve({ error: null, data: [next], count: 1 });
      },
    };
    return api;
  };
  return {
    from,
    rpc: async (_name: string, args: { p_actor: 'approve' | 'decline' }) => {
      const row = read();
      if (row.review_status !== 'pending_approval' || row.status !== 'hold') {
        return { data: { claimed: false, reason: 'not_pending' }, error: null };
      }
      const claimedAt = typeof row.review_claimed_at === 'string' ? row.review_claimed_at : null;
      if (reviewClaimIsActive(claimedAt, Date.now())) {
        return { data: { claimed: false, reason: 'in_progress' }, error: null };
      }
      const stamp = new Date().toISOString();
      write({ ...row, review_claimed_at: stamp, review_claimed_by: args.p_actor });
      return {
        data: {
          claimed: true,
          reason: 'claimed',
          review_claimed_at: stamp,
          review_claimed_by: args.p_actor,
        },
        error: null,
      };
    },
  } as unknown as SupabaseClient<Database>;
}
