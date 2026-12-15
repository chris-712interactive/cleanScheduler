import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QUICKBOOKS_PRODUCTION_API_HOST,
  QUICKBOOKS_REVOKE_URL,
  QUICKBOOKS_SANDBOX_API_HOST,
  QUICKBOOKS_TOKEN_URL,
} from '@/lib/quickbooks/config';
import { intuitAccountingRequest } from '@/lib/quickbooks/http';
import { refreshQuickBooksAccessToken, revokeQuickBooksToken } from '@/lib/quickbooks/oauth';
import { isQuickBooksOutboundAllowed } from '@/lib/quickbooks/outbound';
import { OutboundSuppressedError } from '@/lib/outbound/suppression';

const suppressed = {
  OUTBOUND_SUPPRESSED: '1',
  NODE_ENV: 'test',
} as const;

describe('isQuickBooksOutboundAllowed', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('allows Intuit when suppression is on and the environment is sandbox', () => {
    expect(
      isQuickBooksOutboundAllowed({
        env: { ...suppressed, QUICKBOOKS_ENVIRONMENT: 'sandbox' },
        environment: 'sandbox',
        targetUrl: `${QUICKBOOKS_SANDBOX_API_HOST}/v3/company/1/invoice`,
      }),
    ).toBe(true);
    expect(
      isQuickBooksOutboundAllowed({
        env: { ...suppressed, QUICKBOOKS_ENVIRONMENT: 'sandbox' },
        targetUrl: QUICKBOOKS_TOKEN_URL,
      }),
    ).toBe(true);
    expect(
      isQuickBooksOutboundAllowed({
        env: { ...suppressed, QUICKBOOKS_ENVIRONMENT: 'sandbox' },
        targetUrl: QUICKBOOKS_REVOKE_URL,
      }),
    ).toBe(true);
  });

  it('blocks Intuit when suppression is on and the environment is production', () => {
    const env = { ...suppressed, QUICKBOOKS_ENVIRONMENT: 'production' };
    expect(isQuickBooksOutboundAllowed({ env, environment: 'production' })).toBe(false);
    expect(
      isQuickBooksOutboundAllowed({
        env,
        environment: 'sandbox',
        targetUrl: QUICKBOOKS_SANDBOX_API_HOST,
      }),
    ).toBe(false);
    expect(
      isQuickBooksOutboundAllowed({
        env: { ...suppressed, QUICKBOOKS_ENVIRONMENT: 'sandbox' },
        environment: 'production',
        targetUrl: QUICKBOOKS_SANDBOX_API_HOST,
      }),
    ).toBe(false);
    expect(
      isQuickBooksOutboundAllowed({
        env: { ...suppressed, QUICKBOOKS_ENVIRONMENT: 'sandbox' },
        environment: 'sandbox',
        targetUrl: `${QUICKBOOKS_PRODUCTION_API_HOST}/v3/company/1/invoice`,
      }),
    ).toBe(false);
  });

  it('blocks Intuit when suppression is on and the environment is unset', () => {
    expect(isQuickBooksOutboundAllowed({ env: suppressed })).toBe(false);
    expect(
      isQuickBooksOutboundAllowed({
        env: { ...suppressed, QUICKBOOKS_ENVIRONMENT: '   ' },
        targetUrl: QUICKBOOKS_SANDBOX_API_HOST,
      }),
    ).toBe(false);
    expect(
      isQuickBooksOutboundAllowed({
        env: { ...suppressed, QUICKBOOKS_ENVIRONMENT: 'Sandbox' },
        targetUrl: QUICKBOOKS_SANDBOX_API_HOST,
      }),
    ).toBe(false);
  });

  it('keeps the previous allow decision when suppression is off', () => {
    expect(
      isQuickBooksOutboundAllowed({
        env: { NODE_ENV: 'test', QUICKBOOKS_ENVIRONMENT: 'production' },
        environment: 'production',
        targetUrl: QUICKBOOKS_PRODUCTION_API_HOST,
      }),
    ).toBe(true);
    expect(
      isQuickBooksOutboundAllowed({
        env: { NODE_ENV: 'test' },
        targetUrl: QUICKBOOKS_SANDBOX_API_HOST,
      }),
    ).toBe(true);
    expect(
      isQuickBooksOutboundAllowed({
        env: { NODE_ENV: 'test', OUTBOUND_SUPPRESSED: '0', QUICKBOOKS_ENVIRONMENT: 'sandbox' },
      }),
    ).toBe(true);
  });
});

describe('QuickBooks Intuit calls under suppression', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('calls the sandbox host when suppression is on and the environment is sandbox', async () => {
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('QUICKBOOKS_ENVIRONMENT', 'sandbox');
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(new URL(String(input)).hostname).toBe('sandbox-quickbooks.api.intuit.com');
      expect(new URL(String(input)).hostname).not.toBe('quickbooks.api.intuit.com');
      return new Response(JSON.stringify({ QueryResponse: {} }), { status: 200 });
    });
    await intuitAccountingRequest({
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      method: 'GET',
      path: 'query?query=select',
      operation: 'query',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();

    const tokenFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(QUICKBOOKS_TOKEN_URL);
      return new Response(
        JSON.stringify({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 }),
        { status: 200 },
      );
    });
    await refreshQuickBooksAccessToken({
      clientId: 'id',
      clientSecret: 'secret',
      refreshToken: 'refresh',
      fetchImpl: tokenFetch as unknown as typeof fetch,
    });
    expect(tokenFetch).toHaveBeenCalledOnce();

    const revokeFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(QUICKBOOKS_REVOKE_URL);
      return new Response(null, { status: 200 });
    });
    await revokeQuickBooksToken({
      clientId: 'id',
      clientSecret: 'secret',
      refreshToken: 'refresh',
      fetchImpl: revokeFetch as unknown as typeof fetch,
    });
    expect(revokeFetch).toHaveBeenCalledOnce();
  });

  it('does not call Intuit when suppression is on and the environment is production', async () => {
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('QUICKBOOKS_ENVIRONMENT', 'production');
    const fetchImpl = vi.fn();
    await expect(
      intuitAccountingRequest({
        environment: 'sandbox',
        realmId: '123',
        accessToken: 'token',
        method: 'GET',
        path: 'companyinfo/123',
        operation: 'company',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(OutboundSuppressedError);
    await expect(
      refreshQuickBooksAccessToken({
        clientId: 'id',
        clientSecret: 'secret',
        refreshToken: 'refresh',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(OutboundSuppressedError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not call Intuit when suppression is on and the environment is unset', async () => {
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('QUICKBOOKS_ENVIRONMENT', '');
    const fetchImpl = vi.fn();
    await expect(
      revokeQuickBooksToken({
        clientId: 'id',
        clientSecret: 'secret',
        refreshToken: 'refresh',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(OutboundSuppressedError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('still calls Intuit when suppression is off, including a sandbox company', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('QUICKBOOKS_ENVIRONMENT', 'sandbox');
    let called = '';
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      called = String(input);
      return new Response(JSON.stringify({}), { status: 200 });
    });
    await intuitAccountingRequest({
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      method: 'GET',
      path: 'companyinfo/123',
      operation: 'company',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(new URL(called).hostname).toBe('sandbox-quickbooks.api.intuit.com');
  });
});
