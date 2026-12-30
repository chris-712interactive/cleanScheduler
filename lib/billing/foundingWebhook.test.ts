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
    }),
    updates,
  };
  return admin;
}

describe('founding webhooks', () => {
  it('ignores a replayed prepaid checkout after the row is already paid', async () => {
    const admin = adminStub({
      tenant_id: 't1',
      paid_started_at: '2026-01-20T00:00:00.000Z',
      choice: 'prepaid',
      free_ends_at: '2026-01-31T00:00:00.000Z',
    });
    const stripe = { subscriptions: { retrieve: vi.fn() } };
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
        id: 'cs_1',
        payment_intent: 'pi_1',
        customer: 'cus_1',
      } as never,
    );
    expect(handled).toBe(true);
    expect(admin.updates).toHaveLength(0);
  });

  it('locks a prepaid workspace when the founding payment is refunded', async () => {
    const admin = adminStub({
      tenant_id: 't1',
      choice: 'prepaid',
      status: 'paid',
    });
    await handleFoundingPrepaidRefund(admin as never, 'pi_1');
    expect(admin.updates.some((row) => row.patch.status === 'refunded')).toBe(true);
    expect(admin.updates.some((row) => row.patch.status === 'canceled')).toBe(true);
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
