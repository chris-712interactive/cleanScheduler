import { describe, expect, it, vi } from 'vitest';
import { visitAlertCopy } from '@/lib/schedule/visitAlerts';

vi.mock('@/lib/outbound/suppression', () => ({ isOutboundSuppressed: () => false }));
vi.mock('@/lib/email/resend', () => ({
  isResendConfigured: () => false,
  sendTransactionalEmail: async () => ({ ok: true, suppressed: true }),
}));
vi.mock('@/lib/email/notifyCleanerScheduleChanges', () => ({
  queueCleanerScheduleNotice: () => {},
}));
vi.mock('@/lib/email/officeVisitNotifications', () => ({
  notifyCustomerOfficeVisitCancelled: async () => ({ emailed: 0, skipped: 'not_configured' }),
}));

import { markVisitPaymentFailed } from '@/lib/schedule/notifyVisitCancellation';
import { authorizeUpcomingQuoteHolds } from '@/lib/booking/authorizeUpcomingQuotes';

describe('visit alert copy', () => {
  it('names a cancellation and a failed payment without taking the visit off the schedule', () => {
    expect(visitAlertCopy('visit_cancelled', 'Weekly clean').title).toBe(
      'Visit cancelled: Weekly clean',
    );
    expect(visitAlertCopy('payment_failed', 'Weekly clean').body).toContain(
      'stays on the schedule',
    );
  });
});

describe('failed card holds', () => {
  it('marks the visit at risk and does not cancel it', async () => {
    const updates: Array<{ table: string; payload: Record<string, unknown> }> = [];
    const visit = {
      id: 'visit-1',
      title: 'Thursday clean',
      starts_at: '2026-06-08T14:00:00.000Z',
      ends_at: '2026-06-08T16:00:00.000Z',
      status: 'scheduled',
      schedule_risk: null,
    };
    const admin = {
      from(table: string) {
        const api = {
          select() {
            return api;
          },
          eq() {
            return api;
          },
          in() {
            return api;
          },
          gt() {
            return api;
          },
          lte() {
            return api;
          },
          update(payload: Record<string, unknown>) {
            updates.push({ table, payload });
            return api;
          },
          insert() {
            return Promise.resolve({ error: null });
          },
          maybeSingle: async () => ({
            data:
              table === 'tenant_scheduled_visits'
                ? visit
                : table === 'tenant_stripe_connect_accounts'
                  ? { stripe_account_id: 'acct_test' }
                  : { slug: 'acme', name: 'Acme', timezone: 'America/New_York' },
            error: null,
          }),
          then(resolve: (value: { data: unknown[]; error: null }) => void) {
            resolve({
              data:
                table === 'tenant_instant_bookings'
                  ? [
                      {
                        id: 'booking-1',
                        tenant_id: 'tenant-1',
                        visit_id: 'visit-1',
                        status: 'confirmed',
                        authorization_state: 'setup_saved',
                        authorization_expires_at: null,
                        starts_at: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
                        price_cents: 12000,
                        quoted_amount_cents: 12000,
                        adjusted_amount_cents: null,
                        stripe_payment_method_id: 'pm_test',
                        stripe_payment_intent_id: null,
                        stripe_customer_id: 'cus_test',
                        currency: 'usd',
                      },
                    ]
                  : table === 'tenant_memberships'
                    ? []
                    : [],
              error: null,
            });
          },
        };
        return api;
      },
    };

    await markVisitPaymentFailed(admin as never, { tenantId: 'tenant-1', visitId: 'visit-1' });
    expect(updates.some((row) => row.payload.status === 'cancelled')).toBe(false);
    expect(updates).toContainEqual({
      table: 'tenant_scheduled_visits',
      payload: { schedule_risk: 'payment_failed' },
    });

    updates.length = 0;
    const stripe = {
      paymentIntents: {
        create: async () => {
          throw Object.assign(new Error('card declined'), { code: 'card_declined' });
        },
        cancel: async () => ({}),
      },
    };
    const result = await authorizeUpcomingQuoteHolds(admin as never, stripe as never);
    expect(result.errors).toBeGreaterThan(0);
    expect(result.authorized).toBe(0);
    expect(updates.some((row) => row.payload.status === 'cancelled')).toBe(false);
    expect(updates).toContainEqual({
      table: 'tenant_scheduled_visits',
      payload: { schedule_risk: 'payment_failed' },
    });
  });
});
