import { describe, expect, it, vi } from 'vitest';
import { foundingRefundsAllowed } from '@/lib/billing/foundingCardSafeguards';

vi.mock('@/lib/billing/foundingOffer', () => ({
  loadFoundingOffer: async () => ({
    schemaMissing: false,
    offer: { first_paid_at: null, free_ends_at: '2027-02-01T00:00:00.000Z' },
  }),
}));

function adminWith(controls: Record<string, unknown> | null) {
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
          data: table === 'founding_card_controls' ? controls : null,
          error: null,
        }),
      };
    },
  };
}

describe('founding refunds and restore rules', () => {
  it('allows a verified founding workspace to refund while paused', async () => {
    const result = await foundingRefundsAllowed(
      adminWith({
        state: 'paused',
        verified_at: '2027-01-02T00:00:00.000Z',
      }) as never,
      'tenant-1',
    );
    expect(result).toEqual({ ok: true });
  });

  it('refuses refunds for an unverified founding workspace', async () => {
    const result = await foundingRefundsAllowed(
      adminWith({
        state: 'paused',
        verified_at: null,
      }) as never,
      'tenant-1',
    );
    expect(result.ok).toBe(false);
  });
});

describe('admin restore stays platform-only in the action layer', () => {
  it('exports restore through the platform admin action module', async () => {
    const actions = await import('@/lib/admin/foundingCardActions');
    expect(typeof actions.restoreFoundingCardPaymentsAction).toBe('function');
    expect(typeof actions.verifyFoundingCardBusinessAction).toBe('function');
  });
});
