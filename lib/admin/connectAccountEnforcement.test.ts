import { describe, expect, it, vi } from 'vitest';
import {
  enforceConnectExpressAccount,
  sanitizeEnforcementError,
} from '@/lib/admin/connectAccountEnforcement';

describe('enforceConnectExpressAccount', () => {
  it('does not call Stripe when outbound calls are suppressed', async () => {
    const update = vi.fn();
    const reject = vi.fn();
    const result = await enforceConnectExpressAccount({
      accountId: 'acct_123',
      action: 'restrict',
      suppressed: true,
      client: { accounts: { update, reject } },
    });
    expect(result).toEqual({ ok: true, detail: 'suppressed' });
    expect(update).not.toHaveBeenCalled();
    expect(reject).not.toHaveBeenCalled();
  });

  it('pauses payouts on restrict and rejects with reason fraud', async () => {
    const update = vi.fn(async () => ({ id: 'acct_123' }));
    const reject = vi.fn(async () => ({ id: 'acct_123' }));
    const client = { accounts: { update, reject } };

    await enforceConnectExpressAccount({
      accountId: 'acct_123',
      action: 'restrict',
      suppressed: false,
      client,
    });
    expect(update).toHaveBeenCalledWith('acct_123', {
      metadata: { cs_fraud_restricted: 'true' },
      settings: { payouts: { schedule: { interval: 'manual' } } },
    });

    const rejected = await enforceConnectExpressAccount({
      accountId: 'acct_123',
      action: 'reject',
      suppressed: false,
      client,
    });
    expect(rejected).toEqual({ ok: true, detail: 'rejected' });
    expect(reject).toHaveBeenCalledWith('acct_123', { reason: 'fraud' });
  });

  it('returns a redacted error when Stripe throws', async () => {
    const result = await enforceConnectExpressAccount({
      accountId: 'acct_123',
      action: 'reject',
      suppressed: false,
      client: {
        accounts: {
          update: async () => ({ id: 'acct_123' }),
          reject: async () => {
            throw new Error('Stripe rejected sk_live_secretvalue');
          },
        },
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).not.toContain('sk_live_');
      expect(result.error).toContain('[redacted]');
    }
    expect(sanitizeEnforcementError(new Error('whsec_abc'))).toBe('[redacted]');
  });

  it('refuses an account id that is not an Express acct_ id', async () => {
    const result = await enforceConnectExpressAccount({
      accountId: 'cus_123',
      action: 'restrict',
      suppressed: false,
      client: null,
    });
    expect(result).toEqual({ ok: false, error: 'Connect account id is missing.' });
  });
});
