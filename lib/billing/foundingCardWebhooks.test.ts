import { beforeEach, describe, expect, it, vi } from 'vitest';

const complete = vi.fn();
const release = vi.fn();
const recordFailure = vi.fn();
const findReservation = vi.fn();
const allow = vi.fn();

vi.mock('@/lib/stripe/connectChargeMirrorHandlers', () => ({
  resolveConnectTenantId: async () => 'tenant-1',
}));
vi.mock('@/lib/billing/foundingCardSafeguards', () => ({
  completeFoundingCardReservation: (...args: unknown[]) => complete(...args),
  releaseFoundingCardReservation: (...args: unknown[]) => release(...args),
  recordFoundingCardFailure: (...args: unknown[]) => recordFailure(...args),
  findFoundingCardReservation: (...args: unknown[]) => findReservation(...args),
  foundingCardsAllowConnect: (...args: unknown[]) => allow(...args),
  readFoundingCardAttemptKey: (metadata: Record<string, string> | null | undefined) =>
    metadata?.founding_card_attempt_key ?? null,
}));
vi.mock('@/lib/billing/foundingCardShutdown', () => ({
  shutdownFoundingCardPayments: async () => ({ ok: true }),
}));

import {
  handleFoundingCardCheckoutExpired,
  handleFoundingCardPaymentFailed,
  handleFoundingCardPaymentSucceeded,
} from '@/lib/billing/foundingCardWebhooks';

describe('founding card webhook reservation keys', () => {
  beforeEach(() => {
    complete.mockReset();
    release.mockReset();
    recordFailure.mockReset();
    findReservation.mockReset();
    allow.mockReset();
    allow.mockResolvedValue({ founding: true, paused: false });
  });

  it('completes the reservation named in PaymentIntent metadata', async () => {
    await handleFoundingCardPaymentSucceeded(
      { from: () => ({ insert: async () => ({}) }) } as never,
      {
        id: 'pi_guest',
        metadata: {
          tenant_id: 'tenant-1',
          invoice_id: 'inv-1',
          founding_card_attempt_key: 'guest-pay-token-1-5000',
        },
      } as never,
      'acct_1',
    );
    expect(complete).toHaveBeenCalledWith(
      expect.anything(),
      'tenant-1',
      'guest-pay-token-1-5000',
      'pi_guest',
      'inv-1',
    );
  });

  it('releases the metadata reservation when Checkout expires', async () => {
    findReservation.mockResolvedValue({
      attempt_key: 'booking-checkout-booking-1-12000',
      ip_hash: 'abc',
      office_started: false,
      invoice_id: null,
    });
    await handleFoundingCardCheckoutExpired(
      {} as never,
      {
        id: 'cs_book',
        metadata: {
          tenant_id: 'tenant-1',
          founding_card_attempt_key: 'booking-checkout-booking-1-12000',
        },
      } as never,
      'acct_1',
    );
    expect(release).toHaveBeenCalledWith({}, 'tenant-1', 'booking-checkout-booking-1-12000');
  });

  it('copies ip_hash and office_started from the matching reservation on failure', async () => {
    findReservation.mockResolvedValue({
      attempt_key: 'portal-saved-inv-1',
      ip_hash: 'hashed-ip',
      office_started: false,
      invoice_id: 'inv-1',
    });
    await handleFoundingCardPaymentFailed(
      {} as never,
      {
        id: 'pi_fail',
        metadata: {
          tenant_id: 'tenant-1',
          invoice_id: 'inv-1',
          customer_id: 'cus_1',
          kind: 'tenant_invoice_saved_card',
          founding_card_attempt_key: 'portal-saved-inv-1',
        },
      } as never,
      'acct_1',
    );
    expect(recordFailure).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        ipHash: 'hashed-ip',
        officeStarted: false,
        invoiceId: 'inv-1',
      }),
    );
  });
});
