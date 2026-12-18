import { getStripe } from '@/lib/stripe/server';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';

export type ConnectEnforcementAction = 'restrict' | 'reject';

export type ConnectEnforcementClient = {
  accounts: {
    update: (
      id: string,
      params: {
        metadata?: Record<string, string>;
        settings?: { payouts?: { schedule?: { interval: 'manual' } } };
      },
    ) => Promise<{ id?: string }>;
    reject: (id: string, params: { reason: 'fraud' }) => Promise<{ id?: string }>;
  };
};

export type ConnectEnforcementResult =
  { ok: true; detail: 'restricted' | 'rejected' | 'suppressed' } | { ok: false; error: string };

export function sanitizeEnforcementError(error: unknown): string {
  const raw = error instanceof Error ? error.message : 'Stripe request failed';
  return raw
    .replace(/sk_(live|test)_[A-Za-z0-9]+/gi, '[redacted]')
    .replace(/\brk_(live|test)_[A-Za-z0-9]+/gi, '[redacted]')
    .replace(/whsec_[A-Za-z0-9]+/gi, '[redacted]')
    .slice(0, 240);
}

/**
 * Restrict pauses Express payouts. Reject closes the account for fraud.
 * When outbound calls are suppressed, Stripe is not called.
 */
export async function enforceConnectExpressAccount(options: {
  accountId: string;
  action: ConnectEnforcementAction;
  suppressed: boolean;
  client: ConnectEnforcementClient | null;
}): Promise<ConnectEnforcementResult> {
  const accountId = options.accountId.trim();
  if (!accountId.startsWith('acct_')) {
    return { ok: false, error: 'Connect account id is missing.' };
  }
  if (options.suppressed) {
    return { ok: true, detail: 'suppressed' };
  }
  if (!options.client) {
    return { ok: false, error: 'Stripe is not configured.' };
  }

  try {
    if (options.action === 'reject') {
      await options.client.accounts.reject(accountId, { reason: 'fraud' });
      return { ok: true, detail: 'rejected' };
    }
    await options.client.accounts.update(accountId, {
      metadata: { cs_fraud_restricted: 'true' },
      settings: { payouts: { schedule: { interval: 'manual' } } },
    });
    return { ok: true, detail: 'restricted' };
  } catch (error) {
    return { ok: false, error: sanitizeEnforcementError(error) };
  }
}

export async function enforceConnectExpressAccountLive(options: {
  accountId: string;
  action: ConnectEnforcementAction;
}): Promise<ConnectEnforcementResult> {
  if (isOutboundSuppressed()) {
    return enforceConnectExpressAccount({
      ...options,
      suppressed: true,
      client: null,
    });
  }
  const stripe = getStripe();
  return enforceConnectExpressAccount({
    ...options,
    suppressed: false,
    client: stripe,
  });
}
