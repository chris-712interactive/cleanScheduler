import { readOutboundSuppression } from '@/lib/outbound/suppression';
import {
  QUICKBOOKS_AUTHORIZE_URL,
  QUICKBOOKS_PRODUCTION_API_HOST,
  QUICKBOOKS_REVOKE_URL,
  QUICKBOOKS_SANDBOX_API_HOST,
  QUICKBOOKS_TOKEN_URL,
  type QuickBooksEnvironment,
} from '@/lib/quickbooks/config';

type EnvSource = Record<string, string | undefined>;

function clean(value: string | undefined): string {
  return value?.trim() ?? '';
}

function httpsHostname(targetUrl: string): string | null {
  try {
    const url = new URL(targetUrl);
    if (url.username || url.password) return null;
    if (url.protocol !== 'https:') return null;
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

const PRODUCTION_API_HOSTNAME = httpsHostname(QUICKBOOKS_PRODUCTION_API_HOST);
const SANDBOX_EXCEPTION_HOSTS = new Set(
  [
    QUICKBOOKS_SANDBOX_API_HOST,
    QUICKBOOKS_TOKEN_URL,
    QUICKBOOKS_REVOKE_URL,
    QUICKBOOKS_AUTHORIZE_URL,
  ].map((target) => httpsHostname(target)),
);

function configuredEnvironment(env: EnvSource): QuickBooksEnvironment | null {
  const raw = clean(env.QUICKBOOKS_ENVIRONMENT);
  if (raw === 'sandbox' || raw === 'production') return raw;
  return null;
}

/**
 * Whether this process may call Intuit for QuickBooks.
 *
 * When outbound calls are not suppressed, this returns true and leaves the
 * production-host guard in `quickBooksApiHost` unchanged.
 * When they are suppressed, Intuit is allowed only if `QUICKBOOKS_ENVIRONMENT`
 * is `sandbox`, the call's own environment is sandbox, and the target host is
 * the sandbox company API or a shared sandbox OAuth host. The production
 * company host is never allowed under suppression.
 */
export function isQuickBooksOutboundAllowed(
  input: {
    environment?: string | null;
    targetUrl?: string | null;
    env?: EnvSource;
  } = {},
): boolean {
  const env = input.env ?? process.env;
  if (!readOutboundSuppression(env)) return true;

  const configured = configuredEnvironment(env);
  if (configured !== 'sandbox') return false;

  const requestEnvironment = clean(input.environment ?? undefined);
  if (requestEnvironment && requestEnvironment !== 'sandbox') return false;

  const targetUrl = clean(input.targetUrl ?? undefined) || QUICKBOOKS_SANDBOX_API_HOST;
  const host = httpsHostname(targetUrl);
  if (!host || !PRODUCTION_API_HOSTNAME || host === PRODUCTION_API_HOSTNAME) return false;
  return SANDBOX_EXCEPTION_HOSTS.has(host);
}
