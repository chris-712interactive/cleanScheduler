import { beforeEach, describe, expect, it, vi } from 'vitest';

const foundingAllow = vi.fn();

vi.mock('@/lib/billing/foundingCardSafeguards', () => ({
  foundingCardsAllowConnect: (...args: unknown[]) => foundingAllow(...args),
}));

import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';

function adminWith(status: string) {
  return {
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
            table === 'tenant_billing_accounts'
              ? { status }
              : { stripe_connect_status: 'complete', connect_charges_frozen_at: null },
          error: null,
        }),
      };
    },
  };
}

describe('requireConnect founding read errors', () => {
  beforeEach(() => {
    foundingAllow.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('keeps paid workspaces open when the founding read fails', async () => {
    foundingAllow.mockRejectedValue(new Error('founding_offers unavailable'));
    const result = await requireConnectForOnlinePayments(adminWith('active') as never, 'tenant-1');
    expect(result).toEqual({ ok: true, status: 'complete' });
    expect(console.error).toHaveBeenCalled();
  });

  it('fails closed for a trial when the founding read fails', async () => {
    foundingAllow.mockRejectedValue(new Error('founding_offers unavailable'));
    const result = await requireConnectForOnlinePayments(
      adminWith('trialing') as never,
      'tenant-1',
    );
    expect(result.ok).toBe(false);
    expect(console.error).toHaveBeenCalled();
  });
});
