import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OutboundSuppressedError } from '@/lib/outbound/suppression';
import { isQuickBooksSyncAllowed, quickBooksSettingsBlock } from '@/lib/quickbooks/access';
import { quickBooksApiHost, readQuickBooksEnv } from '@/lib/quickbooks/config';
import {
  decryptQuickBooksToken,
  encryptQuickBooksToken,
  QuickBooksCryptoError,
} from '@/lib/quickbooks/crypto';
import {
  evaluateOAuthCallback,
  hashQuickBooksOAuthState,
  quickBooksAuthorizeUrl,
  refreshQuickBooksAccessToken,
} from '@/lib/quickbooks/oauth';
import {
  backoffDelayMs,
  isQuickBooksLinkDue,
  linksForConnection,
  nextLinkAfterPush,
  quickBooksExternalKey,
  retryQuickBooksLink,
  type QuickBooksLinkState,
} from '@/lib/quickbooks/policy';
import { pushQuickBooksRecord, type QuickBooksSnapshot } from '@/lib/quickbooks/pushRecord';
import type { QuickBooksTaxMapping } from '@/lib/quickbooks/taxCodes';
import { canConnectQuickBooks, canReviewQuickBooksSync } from '@/lib/quickbooks/roles';
import { runQuickBooksBatch, type QuickBooksBatchRecord } from '@/lib/quickbooks/runBatch';

const KEY = Buffer.alloc(32, 9).toString('base64');
const NOW = new Date('2026-12-14T12:00:00.000Z');

function invoiceSnapshot(overrides: Partial<QuickBooksSnapshot> = {}): QuickBooksSnapshot {
  return {
    tenantId: 'tenant-a',
    localType: 'invoice',
    localId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    externalKey: 'CSIaaaaaaaabbbbccc',
    qboId: null,
    syncToken: null,
    qboType: 'Invoice',
    localTotalCents: 10000,
    invoiceStatus: 'open',
    bounced: false,
    displayName: 'Weekly clean',
    email: null,
    phone: null,
    companyName: null,
    customerQboId: '42',
    invoiceQboId: null,
    ...overrides,
  };
}

function linkState(overrides: Partial<QuickBooksLinkState> = {}): QuickBooksLinkState {
  return {
    tenantId: 'tenant-a',
    localType: 'invoice',
    localId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    qboId: '55',
    syncToken: '1',
    status: 'pending',
    localTotalCents: 10000,
    qboTotalCents: null,
    lastError: null,
    attemptCount: 0,
    nextAttemptAt: NOW.toISOString(),
    claimedAt: null,
    ...overrides,
  };
}

function jsonResponse(status: number, json: unknown): Response {
  return new Response(JSON.stringify(json), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('QuickBooks roles', () => {
  it('lets only the owner connect and only owners and admins review', () => {
    expect(canConnectQuickBooks('owner')).toBe(true);
    expect(canConnectQuickBooks('admin')).toBe(false);
    expect(canConnectQuickBooks('employee')).toBe(false);
    expect(canConnectQuickBooks('viewer')).toBe(false);
    expect(canReviewQuickBooksSync('owner')).toBe(true);
    expect(canReviewQuickBooksSync('admin')).toBe(true);
    expect(canReviewQuickBooksSync('employee')).toBe(false);
    expect(canReviewQuickBooksSync('viewer')).toBe(false);
  });
});

describe('QuickBooks config', () => {
  it('hides the integration when the Intuit env vars are missing', () => {
    expect(readQuickBooksEnv({})).toEqual({ status: 'missing' });
  });

  it('refuses a production company from a non-production app', () => {
    expect(
      readQuickBooksEnv({
        QUICKBOOKS_CLIENT_ID: 'id',
        QUICKBOOKS_CLIENT_SECRET: 'secret',
        QUICKBOOKS_ENVIRONMENT: 'production',
        NEXT_PUBLIC_APP_ENV: 'dev',
      }).status,
    ).toBe('mismatched');
  });

  it('keeps the production company API unreachable unless the app is prod', () => {
    expect(() => quickBooksApiHost('production', { NEXT_PUBLIC_APP_ENV: 'dev' })).toThrow(/prod/);
    expect(() => quickBooksApiHost('production', { NEXT_PUBLIC_APP_ENV: 'local' })).toThrow(/prod/);
    expect(quickBooksApiHost('production', { NEXT_PUBLIC_APP_ENV: 'prod' })).toBe(
      'https://quickbooks.api.intuit.com',
    );
    expect(quickBooksApiHost('sandbox', { NEXT_PUBLIC_APP_ENV: 'dev' })).toBe(
      'https://sandbox-quickbooks.api.intuit.com',
    );
  });

  it('is ready for sandbox outside production', () => {
    const state = readQuickBooksEnv({
      QUICKBOOKS_CLIENT_ID: 'id',
      QUICKBOOKS_CLIENT_SECRET: 'secret',
      QUICKBOOKS_ENVIRONMENT: 'sandbox',
      NEXT_PUBLIC_APP_ENV: 'local',
    });
    expect(state.status).toBe('ready');
  });
});

describe('QuickBooks plan gate', () => {
  it('allows Business and Pro and blocks Starter, trial, and paused', () => {
    expect(isQuickBooksSyncAllowed({ plan: 'business', stripeSubscriptionStatus: 'active' })).toBe(
      true,
    );
    expect(isQuickBooksSyncAllowed({ plan: 'pro', stripeSubscriptionStatus: null })).toBe(true);
    expect(isQuickBooksSyncAllowed({ plan: 'starter', stripeSubscriptionStatus: 'active' })).toBe(
      false,
    );
    expect(isQuickBooksSyncAllowed({ plan: 'trial', stripeSubscriptionStatus: null })).toBe(false);
    expect(isQuickBooksSyncAllowed({ plan: 'pro', stripeSubscriptionStatus: ' paused ' })).toBe(
      false,
    );
  });

  it('hides Connect when the plan is paused or the Intuit env is missing', () => {
    expect(
      quickBooksSettingsBlock({
        paused: true,
        entitled: false,
        schemaMissing: false,
        misconfigured: false,
        configured: true,
      }),
    ).toBe('paused');
    expect(
      quickBooksSettingsBlock({
        paused: false,
        entitled: false,
        schemaMissing: false,
        misconfigured: false,
        configured: true,
      }),
    ).toBe('upgrade');
    expect(
      quickBooksSettingsBlock({
        paused: false,
        entitled: true,
        schemaMissing: false,
        misconfigured: false,
        configured: false,
      }),
    ).toBe('coming-soon');
  });
});

describe('QuickBooks OAuth state', () => {
  const state = 'state-token-value-with-enough-length';
  const stored = {
    stateHash: hashQuickBooksOAuthState(state),
    expiresAt: '2026-12-14T12:10:00.000Z',
    consumedAt: null,
  };

  it('accepts a matching cookie, query, and unused hash', () => {
    expect(
      evaluateOAuthCallback({
        cookieState: state,
        queryState: state,
        stored,
        now: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it('rejects a missing cookie, a mismatched cookie, expiry, and reuse', () => {
    expect(
      evaluateOAuthCallback({ cookieState: null, queryState: state, stored, now: NOW }).ok,
    ).toBe(false);
    expect(
      evaluateOAuthCallback({
        cookieState: 'other-token-value-with-enough-length',
        queryState: state,
        stored,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: 'mismatch' });
    expect(
      evaluateOAuthCallback({
        cookieState: state,
        queryState: state,
        stored,
        now: new Date('2026-12-14T12:10:00.000Z'),
      }),
    ).toEqual({ ok: false, reason: 'expired' });
    expect(
      evaluateOAuthCallback({
        cookieState: state,
        queryState: state,
        stored: { ...stored, consumedAt: NOW.toISOString() },
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: 'reused' });
  });

  it('puts the accounting scope and state on the authorize URL', () => {
    const url = new URL(
      quickBooksAuthorizeUrl({
        clientId: 'client',
        redirectUri: 'https://dev.cleanscheduler.com/api/quickbooks/callback',
        state,
      }),
    );
    expect(url.origin + url.pathname).toBe('https://appcenter.intuit.com/connect/oauth2');
    expect(url.searchParams.get('scope')).toBe('com.intuit.quickbooks.accounting');
    expect(url.searchParams.get('state')).toBe(state);
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://dev.cleanscheduler.com/api/quickbooks/callback',
    );
  });

  it('stores only a hash of the state', () => {
    expect(hashQuickBooksOAuthState(state)).toBe(createHash('sha256').update(state).digest('hex'));
    expect(hashQuickBooksOAuthState(state)).not.toBe(state);
  });
});

describe('QuickBooks token refresh', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not call Intuit when outbound calls are suppressed', async () => {
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    vi.stubEnv('NODE_ENV', 'test');
    const fetchImpl = vi.fn();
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

  it('exchanges the refresh token and returns a new access token', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      expect(body).toContain('grant_type=refresh_token');
      expect(body).toContain('refresh_token=refresh-old');
      expect(body).not.toContain('access-old');
      expect(
        String(init?.headers && (init.headers as Record<string, string>).Authorization),
      ).toMatch(/^Basic /);
      return jsonResponse(200, {
        access_token: 'access-new',
        refresh_token: 'refresh-new',
        expires_in: 3600,
        x_refresh_token_expires_in: 8000,
      });
    });
    const tokens = await refreshQuickBooksAccessToken({
      clientId: 'id',
      clientSecret: 'secret',
      refreshToken: 'refresh-old',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(tokens.accessToken).toBe('access-new');
    expect(tokens.refreshToken).toBe('refresh-new');
  });
});

describe('QuickBooks token encryption', () => {
  afterEach(() => {
    delete process.env.PROPERTY_ACCESS_CODE_KEY;
  });

  it('round-trips a token for the same tenant and rejects another tenant', () => {
    process.env.PROPERTY_ACCESS_CODE_KEY = KEY;
    const payload = encryptQuickBooksToken('tenant-a', 'access', 'secret-token');
    expect(payload).not.toContain('secret-token');
    expect(decryptQuickBooksToken('tenant-a', 'access', payload)).toBe('secret-token');
    expect(() => decryptQuickBooksToken('tenant-b', 'access', payload)).toThrow(
      QuickBooksCryptoError,
    );
  });
});

describe('QuickBooks sync policy', () => {
  it('builds the same external key shape the database uses', () => {
    expect(quickBooksExternalKey('invoice', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')).toBe(
      'CSIaaaaaaaabbbb4ccc8',
    );
  });

  it('backs off and skips rows that are not due', () => {
    expect(backoffDelayMs(1)).toBe(60_000);
    expect(backoffDelayMs(2)).toBe(120_000);
    expect(backoffDelayMs(20)).toBe(6 * 60 * 60 * 1000);
    expect(
      isQuickBooksLinkDue(
        linkState({ nextAttemptAt: '2026-12-14T13:00:00.000Z', status: 'failed' }),
        NOW,
      ),
    ).toBe(false);
    expect(isQuickBooksLinkDue(linkState({ status: 'mismatch' }), NOW)).toBe(false);
    const retried = retryQuickBooksLink(
      linkState({ status: 'failed', attemptCount: 4, nextAttemptAt: '2026-12-15T00:00:00.000Z' }),
      NOW,
    );
    expect(retried.attemptCount).toBe(0);
    expect(isQuickBooksLinkDue(retried, NOW)).toBe(true);
  });

  it('keeps the QuickBooks id after a failed update', () => {
    const next = nextLinkAfterPush(
      linkState(),
      {
        outcome: 'failed',
        status: 'failed',
        qboId: null,
        syncToken: null,
        qboType: 'Invoice',
        qboTotalCents: null,
        error: 'timeout',
        action: 'update',
      },
      NOW,
    );
    expect(next.qboId).toBe('55');
    expect(next.status).toBe('failed');
    expect(Date.parse(next.nextAttemptAt)).toBeGreaterThan(NOW.getTime());
  });

  it('drops records that belong to another tenant', () => {
    const links = linksForConnection('tenant-a', [
      { tenantId: 'tenant-a', id: '1' },
      { tenantId: 'tenant-b', id: '2' },
    ]);
    expect(links.map((link) => link.id)).toEqual(['1']);
  });
});

describe('QuickBooks push', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not call Intuit when outbound calls are suppressed', async () => {
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    vi.stubEnv('NODE_ENV', 'test');
    const fetchImpl = vi.fn();
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: invoiceSnapshot(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.outcome).toBe('failed');
  });

  it('refuses a record from another tenant before any request', async () => {
    const fetchImpl = vi.fn();
    await expect(
      pushQuickBooksRecord({
        connectionTenantId: 'tenant-b',
        environment: 'sandbox',
        realmId: '123',
        accessToken: 'token',
        incomeItemId: '1',
        incomeItemName: 'Cleaning services',
        snapshot: invoiceSnapshot(),
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/tenant mismatch/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('creates an invoice once when QuickBooks has no matching DocNumber', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body.Id).toBeUndefined();
        expect(body.DocNumber).toBe('CSIaaaaaaaabbbbccc');
        expect(body.TxnTaxDetail).toBeUndefined();
        expect(body.Line[0].SalesItemLineDetail.ItemRef.value).toBe('1');
        return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 100 } });
      }
      return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 100 } });
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: invoiceSnapshot(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toMatchObject({ outcome: 'success', qboId: '77', action: 'create' });
    expect(calls.filter((call) => call.startsWith('POST'))).toHaveLength(1);
  });

  const taxMapping: QuickBooksTaxMapping = {
    taxableCodeId: 'TAX',
    nontaxableCodeId: 'NON',
    knownCodeIds: ['TAX', 'NON', '5'],
  };

  it('sends a taxed invoice as a pre-tax line plus the mapped tax code', async () => {
    const posts: unknown[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        posts.push(body);
        return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 108 } });
      }
      return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 108 } });
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      taxMapping,
      snapshot: invoiceSnapshot({ localTotalCents: 10800, taxCents: 800 }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      TxnTaxDetail: { TotalTax: 8, TxnTaxCodeRef: { value: 'TAX' } },
      Line: [
        {
          Amount: 100,
          SalesItemLineDetail: {
            UnitPrice: 100,
            TaxCodeRef: { value: 'TAX' },
          },
        },
      ],
    });
    expect(result).toMatchObject({ outcome: 'success', qboId: '77', qboTotalCents: 10800 });
  });

  it('sends an untaxed invoice as one full-total line when tax is zero', async () => {
    const posts: unknown[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 100 } });
      }
      return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 100 } });
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      taxMapping,
      snapshot: invoiceSnapshot({ taxCents: 0 }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const body = posts[0] as {
      TxnTaxDetail?: unknown;
      Line: Array<{ Amount: number; SalesItemLineDetail: { TaxCodeRef?: { value: string } } }>;
    };
    expect(body.TxnTaxDetail).toBeUndefined();
    expect(body.Line[0]?.Amount).toBe(100);
    expect(body.Line[0]?.SalesItemLineDetail.TaxCodeRef).toEqual({ value: 'NON' });
    expect(result).toMatchObject({ outcome: 'success', qboTotalCents: 10000 });
  });

  it('keeps the untaxed full-total line when no tax code is configured', async () => {
    const posts: unknown[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 100 } });
      }
      return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 100 } });
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      taxMapping: { taxableCodeId: null, nontaxableCodeId: null, knownCodeIds: [] },
      snapshot: invoiceSnapshot({ taxCents: 0 }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const body = posts[0] as {
      TxnTaxDetail?: unknown;
      Line: Array<{ Amount: number; SalesItemLineDetail: { TaxCodeRef?: unknown } }>;
    };
    expect(body.TxnTaxDetail).toBeUndefined();
    expect(body.Line[0]?.SalesItemLineDetail.TaxCodeRef).toBeUndefined();
    expect(body.Line[0]?.Amount).toBe(100);
    expect(result.outcome).toBe('success');
  });

  it('does not call QuickBooks when a taxed invoice has no tax code', async () => {
    const fetchImpl = vi.fn();
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      taxMapping: { taxableCodeId: null, nontaxableCodeId: 'NON', knownCodeIds: ['NON'] },
      snapshot: invoiceSnapshot({ localTotalCents: 10800, taxCents: 800 }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toMatchObject({ outcome: 'failed', qboId: null });
    expect(result.error).toMatch(/Choose a QuickBooks sales tax code/);
  });

  it('does not call QuickBooks when the mapped tax code is not in the company list', async () => {
    const fetchImpl = vi.fn();
    const missing = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      taxMapping: { taxableCodeId: '9', nontaxableCodeId: null, knownCodeIds: ['TAX', 'NON'] },
      snapshot: invoiceSnapshot({ localTotalCents: 10800, taxCents: 800 }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const malformed = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      taxMapping: { taxableCodeId: 'TAX CODE', nontaxableCodeId: null, knownCodeIds: [] },
      snapshot: invoiceSnapshot({ localTotalCents: 10800, taxCents: 800 }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(missing.outcome).toBe('failed');
    expect(missing.error).toMatch(/not valid/);
    expect(malformed.outcome).toBe('failed');
    expect(malformed.error).toMatch(/not valid/);
  });

  it('updates with the SyncToken from QuickBooks instead of creating another invoice', async () => {
    const posts: unknown[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return jsonResponse(200, { Invoice: { Id: '55', SyncToken: '5', TotalAmt: 100 } });
      }
      if (url.endsWith('/invoice/55') || url.includes('/invoice/55?')) {
        return jsonResponse(200, { Invoice: { Id: '55', SyncToken: '4', TotalAmt: 100 } });
      }
      throw new Error(`unexpected ${url}`);
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: invoiceSnapshot({ qboId: '55', syncToken: '0' }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ Id: '55', SyncToken: '4', sparse: true });
    expect(result.qboId).toBe('55');
    expect(result.action).toBe('update');
  });

  it('retries a stale SyncToken once and still does not create', async () => {
    let reads = 0;
    const tokens: string[] = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { SyncToken: string };
        tokens.push(body.SyncToken);
        if (body.SyncToken === '4') {
          return jsonResponse(400, { Fault: { Error: [{ Message: 'Stale', code: '5010' }] } });
        }
        return jsonResponse(200, { Invoice: { Id: '55', SyncToken: '5', TotalAmt: 100 } });
      }
      reads += 1;
      const token = reads === 1 ? '4' : '5';
      return jsonResponse(200, { Invoice: { Id: '55', SyncToken: token, TotalAmt: 100 } });
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: invoiceSnapshot({ qboId: '55', syncToken: '1' }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(tokens).toEqual(['4', '5']);
    expect(result).toMatchObject({ outcome: 'success', qboId: '55', action: 'update' });
  });

  it('uses an existing DocNumber instead of creating a duplicate', async () => {
    const posts: unknown[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/query')) {
        return jsonResponse(200, {
          QueryResponse: { Invoice: [{ Id: '88', SyncToken: '2', TotalAmt: 100 }] },
        });
      }
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return jsonResponse(200, { Invoice: { Id: '88', SyncToken: '3', TotalAmt: 100 } });
      }
      return jsonResponse(200, { Invoice: { Id: '88', SyncToken: '3', TotalAmt: 100 } });
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: invoiceSnapshot(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(posts).toEqual([expect.objectContaining({ Id: '88', SyncToken: '2' })]);
    expect(result).toMatchObject({ outcome: 'success', qboId: '88', action: 'update' });
  });

  it('marks a mismatch when the read-back total differs', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (init?.method === 'POST') {
        return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 80 } });
      }
      return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 80 } });
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: invoiceSnapshot(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.outcome).toBe('mismatch');
    expect(result.qboId).toBe('77');
    expect(result.qboTotalCents).toBe(8000);
    expect(result.error).toMatch(/80\.00/);
  });

  it('voids an invoice and does not create another one', async () => {
    const posts: string[] = [];
    let reads = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') {
        posts.push(url);
        expect(url).toContain('operation=void');
        const body = JSON.parse(String(init.body));
        expect(body).toMatchObject({ Id: '55', SyncToken: '4' });
        return jsonResponse(200, { Invoice: { Id: '55', SyncToken: '5', TotalAmt: 0 } });
      }
      reads += 1;
      return jsonResponse(200, {
        Invoice: { Id: '55', SyncToken: '4', TotalAmt: reads === 1 ? 100 : 0 },
      });
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: invoiceSnapshot({ qboId: '55', syncToken: '1', invoiceStatus: 'void' }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(posts).toHaveLength(1);
    expect(result).toMatchObject({ outcome: 'success', action: 'void', qboId: '55' });
  });

  it('sends a negative payment as one refund receipt', async () => {
    const posts: unknown[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (init?.method === 'POST') {
        expect(url).toContain('/refundreceipt');
        const body = JSON.parse(String(init.body));
        posts.push(body);
        expect(body.TxnTaxDetail).toBeUndefined();
        return jsonResponse(200, { RefundReceipt: { Id: '9', SyncToken: '0', TotalAmt: 25 } });
      }
      return jsonResponse(200, { RefundReceipt: { Id: '9', SyncToken: '0', TotalAmt: 25 } });
    });
    const result = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: invoiceSnapshot({
        localType: 'payment',
        localId: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        externalKey: 'CSPbbbbbbbbbbbbccc',
        qboType: 'RefundReceipt',
        localTotalCents: -2500,
        invoiceStatus: null,
        displayName: 'Refund',
        customerQboId: '42',
      }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ DocNumber: 'CSPbbbbbbbbbbbbccc' });
    expect(result).toMatchObject({ outcome: 'success', action: 'create', qboId: '9' });
  });

  it('deletes a bounced payment and does not create a replacement when it is already gone', async () => {
    const posts: string[] = [];
    let reads = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') {
        posts.push(url);
        expect(url).toContain('operation=delete');
        return jsonResponse(200, { Payment: { Id: '55', SyncToken: '3', TotalAmt: 0 } });
      }
      reads += 1;
      return jsonResponse(200, {
        Payment: { Id: '55', SyncToken: '2', TotalAmt: reads === 1 ? 50 : 0 },
      });
    });
    const bounced = invoiceSnapshot({
      localType: 'payment',
      qboType: 'Payment',
      qboId: '55',
      syncToken: '1',
      localTotalCents: 0,
      bounced: true,
      invoiceStatus: null,
      displayName: 'Payment',
      customerQboId: '42',
      invoiceQboId: '77',
    });
    const deleted = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: bounced,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(posts).toHaveLength(1);
    expect(deleted).toMatchObject({ outcome: 'success', action: 'delete', qboId: '55' });

    const again = vi.fn(async () => jsonResponse(404, {}));
    const missing = await pushQuickBooksRecord({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: '1',
      incomeItemName: 'Cleaning services',
      snapshot: bounced,
      fetchImpl: again as unknown as typeof fetch,
    });
    expect(again).toHaveBeenCalledTimes(1);
    expect(missing).toMatchObject({ outcome: 'success', action: 'delete', qboId: '55' });
  });
});

describe('QuickBooks batch', () => {
  it('does not sync another tenant in the same batch', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('/company/123/');
      if (String(input).includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (init?.method === 'POST') {
        return jsonResponse(200, { Customer: { Id: '9', SyncToken: '0' } });
      }
      return jsonResponse(200, { Customer: { Id: '9', SyncToken: '0' } });
    });
    const base = {
      externalKey: 'CSCaaaaaaaabbbbccc',
      qboId: null,
      syncToken: null,
      qboType: 'Customer' as const,
      localTotalCents: null,
      invoiceStatus: null,
      bounced: false,
      displayName: 'Ada',
      email: 'ada@example.test',
      phone: null,
      companyName: null,
      customerQboId: null,
      invoiceQboId: null,
      status: 'pending' as const,
      attemptCount: 0,
      nextAttemptAt: NOW.toISOString(),
      claimedAt: null,
      qboTotalCents: null,
      lastError: null,
      customerLocalId: null,
      invoiceLocalId: null,
    };
    const records: QuickBooksBatchRecord[] = [
      {
        ...base,
        id: 'link-a',
        tenantId: 'tenant-a',
        localType: 'customer',
        localId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      },
      {
        ...base,
        id: 'link-b',
        tenantId: 'tenant-b',
        localType: 'customer',
        localId: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        externalKey: 'CSCbbbbbbbbbbbbccc',
      },
    ];
    const outcomes = await runQuickBooksBatch({
      connectionTenantId: 'tenant-a',
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      incomeItemId: null,
      incomeItemName: null,
      records,
      now: NOW,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(outcomes.map((outcome) => outcome.tenantId)).toEqual(['tenant-a']);
    expect(outcomes[0]?.result.qboId).toBe('9');
  });
});
