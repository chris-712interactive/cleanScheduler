import { beforeEach, describe, expect, it, vi } from 'vitest';

const foundingAllow = vi.fn();

vi.mock('@/lib/billing/foundingOffer', () => ({
  loadFoundingOffer: async () => ({
    schemaMissing: false,
    offer: { first_paid_at: '2027-01-01T00:00:00.000Z', free_ends_at: '2027-02-01T00:00:00.000Z' },
  }),
}));

vi.mock('@/lib/billing/foundingCardSafeguards', async () => {
  const actual = await vi.importActual<typeof FoundingCardSafeguards>(
    '@/lib/billing/foundingCardSafeguards',
  );
  return {
    ...actual,
    foundingCardsAllowConnect: (...args: unknown[]) => foundingAllow(...args),
  };
});

import type * as FoundingCardSafeguards from '@/lib/billing/foundingCardSafeguards';
import { FOUNDING_CARD_PAUSED_MESSAGE } from '@/lib/billing/foundingCardLimits';
import { foundingRefundsAllowed } from '@/lib/billing/foundingCardSafeguards';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';

function adminWith(status: string, foundingOffer: { tenant_id: string } | null | 'error') {
  return {
    from(table: string) {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        maybeSingle: async () => {
          if (table === 'founding_offers') {
            if (foundingOffer === 'error') {
              return { data: null, error: { message: 'founding_offers unavailable' } };
            }
            return { data: foundingOffer, error: null };
          }
          return {
            data:
              table === 'tenant_billing_accounts'
                ? { status }
                : { stripe_connect_status: 'complete', connect_charges_frozen_at: null },
            error: null,
          };
        },
      };
    },
  };
}

describe('requireConnect founding read errors', () => {
  beforeEach(() => {
    foundingAllow.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('keeps a non-founding workspace open when the founding read fails', async () => {
    foundingAllow.mockRejectedValue(new Error('founding status unavailable'));
    const result = await requireConnectForOnlinePayments(
      adminWith('active', null) as never,
      'tenant-1',
    );
    expect(result).toEqual({ ok: true, status: 'complete' });
    expect(console.error).toHaveBeenCalled();
  });

  it('pauses a founding workspace when the founding read fails', async () => {
    foundingAllow.mockRejectedValue(new Error('founding status unavailable'));
    const result = await requireConnectForOnlinePayments(
      adminWith('active', { tenant_id: 'tenant-1' }) as never,
      'tenant-1',
    );
    expect(result).toEqual({
      ok: false,
      status: 'complete',
      message: FOUNDING_CARD_PAUSED_MESSAGE,
    });
  });

  it('fails closed when both founding reads fail', async () => {
    foundingAllow.mockRejectedValue(new Error('founding status unavailable'));
    const result = await requireConnectForOnlinePayments(
      adminWith('active', 'error') as never,
      'tenant-1',
    );
    expect(result).toEqual({
      ok: false,
      status: 'complete',
      message: FOUNDING_CARD_PAUSED_MESSAGE,
    });
  });

  it('fails closed for a trial when the founding read fails', async () => {
    foundingAllow.mockRejectedValue(new Error('founding_offers unavailable'));
    const result = await requireConnectForOnlinePayments(
      adminWith('trialing', 'error') as never,
      'tenant-1',
    );
    expect(result.ok).toBe(false);
    expect(console.error).toHaveBeenCalled();
  });

  it('keeps a non-founding paid workspace open when the founding read succeeds', async () => {
    foundingAllow.mockResolvedValue({ founding: false });
    const result = await requireConnectForOnlinePayments(
      adminWith('active', null) as never,
      'tenant-1',
    );
    expect(result).toEqual({ ok: true, status: 'complete' });
  });

  it('blocks card payments for a paused founding workspace', async () => {
    foundingAllow.mockResolvedValue({
      founding: true,
      allowed: false,
      paused: true,
    });
    const result = await requireConnectForOnlinePayments(
      adminWith('active', { tenant_id: 'tenant-1' }) as never,
      'tenant-1',
    );
    expect(result).toEqual({
      ok: false,
      status: 'complete',
      message: FOUNDING_CARD_PAUSED_MESSAGE,
    });
  });

  it('does not use the payment gate for founding refunds while paused', async () => {
    foundingAllow.mockResolvedValue({
      founding: true,
      allowed: false,
      paused: true,
      verified: true,
    });
    const admin = {
      from(table: string) {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          maybeSingle: async () => ({
            data:
              table === 'founding_card_controls'
                ? { state: 'paused', verified_at: '2027-01-02T00:00:00.000Z' }
                : null,
            error: null,
          }),
        };
      },
    };
    const result = await foundingRefundsAllowed(admin as never, 'tenant-1');
    expect(result).toEqual({ ok: true });
  });
});
