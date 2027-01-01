import { describe, expect, it, vi } from 'vitest';
import {
  handleFoundingCheckoutCompleted,
  handleFoundingPrepaidRefund,
} from '@/lib/billing/foundingWebhook';

function adminStub(offer: Record<string, unknown> | null) {
  const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];
  const admin = {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: table === 'founding_offers' ? offer : null,
            error: null,
          }),
        }),
      }),
      update: (patch: Record<string, unknown>) => ({
        eq: async () => {
          updates.push({ table, patch });
          return { error: null };
        },
      }),
      insert: async () => ({ error: null }),
    }),
    updates,
  };
  return admin;
}

describe('founding webhooks', () => {
  it('does not activate a second prepaid payment and records an admin alert', async () => {
    const admin = adminStub({
      tenant_id: 't1',
      paid_started_at: '2026-01-20T00:00:00.000Z',
      first_paid_at: '2026-01-20T00:00:00.000Z',
      choice: 'prepaid',
      prepaid_payment_intent_id: 'pi_first',
      free_ends_at: '2026-01-31T00:00:00.000Z',
    });
    const stripe = {
      subscriptions: { retrieve: vi.fn() },
      refunds: { create: vi.fn().mockResolvedValue({}) },
    };
    const handled = await handleFoundingCheckoutCompleted(
      admin as never,
      stripe as never,
      {
        metadata: {
          checkout_kind: 'founding',
          founding_choice: 'prepaid',
          tenant_id: 't1',
          platform_plan: 'business',
        },
        mode: 'payment',
        payment_status: 'paid',
        id: 'cs_2',
        payment_intent: 'pi_second',
        customer: 'cus_1',
      } as never,
    );
    expect(handled).toBe(true);
    expect(stripe.refunds.create).toHaveBeenCalledWith({ payment_intent: 'pi_second' });
    expect(admin.updates.some((row) => row.patch.extra_charge_alert_detail)).toBe(true);
  });

  it('locks only on a full prepaid refund and ignores a partial refund', async () => {
    const admin = adminStub({
      tenant_id: 't1',
      choice: 'prepaid',
      status: 'paid',
      continue_yes_at: null,
    });
    await handleFoundingPrepaidRefund(admin as never, {
      paymentIntentId: 'pi_1',
      amountRefunded: 1000,
      amountCaptured: 32250,
      fullyRefunded: false,
    });
    expect(admin.updates).toHaveLength(0);

    await handleFoundingPrepaidRefund(admin as never, {
      paymentIntentId: 'pi_1',
      amountRefunded: 32250,
      amountCaptured: 32250,
      fullyRefunded: true,
    });
    expect(admin.updates.some((row) => row.patch.status === 'refunded')).toBe(true);
  });

  it('does not lock a workspace that already continued at the regular price', async () => {
    const admin = adminStub({
      tenant_id: 't1',
      choice: 'prepaid',
      status: 'continued',
      continue_yes_at: '2026-07-01T00:00:00.000Z',
    });
    await handleFoundingPrepaidRefund(admin as never, {
      paymentIntentId: 'pi_1',
      fullyRefunded: true,
      amountRefunded: 32250,
      amountCaptured: 32250,
    });
    expect(admin.updates).toHaveLength(0);
  });

  it('does not treat a normal subscribe checkout as founding', async () => {
    const admin = adminStub(null);
    const handled = await handleFoundingCheckoutCompleted(
      admin as never,
      { subscriptions: { retrieve: vi.fn() } } as never,
      { metadata: { checkout_kind: 'subscribe' }, mode: 'subscription' } as never,
    );
    expect(handled).toBe(false);
  });
});
