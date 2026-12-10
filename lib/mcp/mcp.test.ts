import { describe, expect, it } from 'vitest';
import { defaultPermissionsForSystemRole } from '@/lib/tenant/permissionCatalog';
import {
  actorFromMembership,
  mcpConnectionBlockReason,
  mcpToolsFor,
  projectVisit,
  resolveVisitWindow,
  tenantForToken,
  visibleTenantRows,
  visibleVisits,
  visitListFilter,
  type VisitRow,
} from '@/lib/mcp/access';
import { isApexHostHeader } from '@/lib/mcp/host';
import {
  accessTokenDecision,
  authorizeAgainstClient,
  codeExchangeAllowed,
  parseAuthorizeParams,
  refreshDecision,
  registrationError,
} from '@/lib/mcp/oauthLogic';
import {
  hashOauthSecret,
  pkceS256Challenge,
  pkceVerifierMatches,
  secretsMatch,
} from '@/lib/mcp/pkce';
import {
  CURSOR_DESKTOP_REDIRECT_URI,
  redirectDestinationHost,
  redirectDestinationLabel,
  redirectUriError,
  redirectUriIsRegistered,
  redirectUrisError,
} from '@/lib/mcp/redirectUri';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111510';

function visit(tenantId: string, id: string): VisitRow {
  return {
    id,
    tenant_id: tenantId,
    customer_id: '11111111-1111-4111-8111-111111111201',
    title: id,
    starts_at: '2026-12-07T14:00:00.000Z',
    ends_at: '2026-12-07T15:00:00.000Z',
    status: 'scheduled',
    visit_purpose: 'service',
    notes: 'Bring the key',
    expected_amount_cents: 12000,
  };
}

describe('MCP token binding', () => {
  it('binds the actor to the membership, not a metadata tenant id', () => {
    const actor = actorFromMembership({
      userId: USER,
      membershipTenantId: TENANT_A,
      role: 'owner',
      permissions: defaultPermissionsForSystemRole('owner'),
    });
    expect(actor.tenantId).toBe(TENANT_A);
    expect(tenantForToken({ tokenTenantId: TENANT_A, requestedTenantId: TENANT_B })).toBe('reject');
    expect(tenantForToken({ tokenTenantId: TENANT_A })).toBe(TENANT_A);
  });

  it('rejects platform staff and support sessions', () => {
    expect(
      mcpConnectionBlockReason({
        appRole: 'super_admin',
        currentTenantId: TENANT_A,
        tenantRole: 'owner',
        masqueradeTargetTenantId: null,
      }),
    ).toBe('platform_staff');
    expect(
      mcpConnectionBlockReason({
        appRole: 'sales',
        currentTenantId: null,
        tenantRole: null,
        masqueradeTargetTenantId: null,
      }),
    ).toBe('platform_staff');
    expect(
      mcpConnectionBlockReason({
        appRole: 'employee',
        currentTenantId: TENANT_A,
        tenantRole: 'owner',
        masqueradeTargetTenantId: TENANT_B,
      }),
    ).toBe('support_session');
    expect(
      mcpConnectionBlockReason({
        appRole: 'employee',
        currentTenantId: null,
        tenantRole: null,
        masqueradeTargetTenantId: null,
      }),
    ).toBeNull();
  });

  it('rejects a token whose resource, grant, or membership does not match', () => {
    expect(
      accessTokenDecision({
        found: true,
        expired: false,
        tokenRevoked: false,
        grantRevoked: false,
        resourceMatches: true,
        blocked: false,
        membershipActive: true,
      }),
    ).toBe('ok');
    expect(
      accessTokenDecision({
        found: true,
        expired: false,
        tokenRevoked: false,
        grantRevoked: true,
        resourceMatches: true,
        blocked: false,
        membershipActive: true,
      }),
    ).toBe('reject');
    expect(
      accessTokenDecision({
        found: true,
        expired: false,
        tokenRevoked: false,
        grantRevoked: false,
        resourceMatches: false,
        blocked: false,
        membershipActive: true,
      }),
    ).toBe('reject');
    expect(
      accessTokenDecision({
        found: true,
        expired: false,
        tokenRevoked: false,
        grantRevoked: false,
        resourceMatches: true,
        blocked: true,
        membershipActive: true,
      }),
    ).toBe('reject');
  });

  it('treats a reused refresh token as a revoke', () => {
    expect(
      refreshDecision({
        found: true,
        grantRevoked: false,
        tokenRevoked: false,
        alreadyRotated: false,
        expired: false,
        clientIdMatches: true,
        resourceMatches: true,
      }),
    ).toBe('issue');
    expect(
      refreshDecision({
        found: true,
        grantRevoked: false,
        tokenRevoked: true,
        alreadyRotated: true,
        expired: false,
        clientIdMatches: true,
        resourceMatches: true,
      }),
    ).toBe('reuse_revoke');
  });

  it('stores only a hash and checks PKCE S256', () => {
    const verifier = 'a'.repeat(50);
    const challenge = pkceS256Challenge(verifier);
    expect(pkceVerifierMatches(verifier, challenge)).toBe(true);
    expect(pkceVerifierMatches('b'.repeat(50), challenge)).toBe(false);
    expect(hashOauthSecret('csmcp_secret')).toHaveLength(64);
    expect(secretsMatch(hashOauthSecret('csmcp_secret'), hashOauthSecret('csmcp_secret'))).toBe(
      true,
    );
    expect(secretsMatch(hashOauthSecret('csmcp_secret'), hashOauthSecret('other'))).toBe(false);
  });
});

describe('MCP role filtering and tenant isolation', () => {
  const owner = actorFromMembership({
    userId: USER,
    membershipTenantId: TENANT_A,
    role: 'owner',
    permissions: defaultPermissionsForSystemRole('owner'),
  });
  const employee = actorFromMembership({
    userId: USER,
    membershipTenantId: TENANT_A,
    role: 'employee',
    permissions: defaultPermissionsForSystemRole('owner'),
  });
  const viewer = actorFromMembership({
    userId: USER,
    membershipTenantId: TENANT_A,
    role: 'viewer',
    permissions: defaultPermissionsForSystemRole('viewer'),
  });

  it('gives a field employee only their visits, even if extra permissions are present', () => {
    expect(mcpToolsFor(employee)).toEqual(['list_upcoming_visits', 'get_visit']);
    expect(mcpToolsFor(viewer)).not.toContain('list_invoices');
    expect(mcpToolsFor(owner)).toContain('list_invoices');
    const window = resolveVisitWindow({
      from: null,
      to: null,
      now: new Date('2026-12-07T12:00:00.000Z'),
    });
    if ('error' in window) throw new Error(window.error);
    expect(visitListFilter(employee, window)).toMatchObject({
      tenantId: TENANT_A,
      assigneeUserId: USER,
      limit: 50,
    });
    expect(visitListFilter(owner, window).assigneeUserId).toBeNull();
  });

  it('drops another tenant and an unassigned visit', () => {
    const rows = [visit(TENANT_A, 'mine'), visit(TENANT_B, 'theirs'), visit(TENANT_A, 'open')];
    expect(visibleVisits(employee, rows, new Set(['mine'])).map((row) => row.id)).toEqual(['mine']);
    expect(visibleVisits(owner, rows, new Set()).map((row) => row.id)).toEqual(['mine', 'open']);
    expect(visibleTenantRows(owner, [{ tenant_id: TENANT_B, id: 'x' }])).toEqual([]);
  });

  it('omits billing amounts for a field employee', () => {
    const row = visit(TENANT_A, 'mine');
    const projected = projectVisit(employee, row, {
      name: 'Riley Example',
      phone: '555',
      address: '1 Home Street',
    });
    expect(projected.expected_amount_cents).toBeUndefined();
    expect(projected).not.toHaveProperty('access_codes_ciphertext');
    expect(JSON.stringify(projected)).not.toContain('stripe');
    expect(
      projectVisit(owner, row, { name: 'Riley', phone: null, address: null }).expected_amount_cents,
    ).toBe(12000);
  });
});

describe('MCP OAuth request checks', () => {
  const resource = 'http://lvh.me:3000/api/mcp';

  function authorizeQuery(): URLSearchParams {
    return new URLSearchParams({
      response_type: 'code',
      client_id: 'mcp_abcDEF1234567890',
      redirect_uri: 'http://127.0.0.1:3000/callback',
      code_challenge: 'a'.repeat(43),
      code_challenge_method: 'S256',
      state: 'state-1',
      scope: 'mcp:read',
      resource,
    });
  }

  it('requires PKCE, state, and an exact redirect URI', () => {
    const parsed = parseAuthorizeParams(authorizeQuery());
    if (!('clientId' in parsed)) throw new Error(parsed.description);
    expect(
      authorizeAgainstClient({
        request: parsed,
        registeredRedirects: ['http://127.0.0.1:3000/callback'],
        clientRevoked: false,
        expectedResource: resource,
      }),
    ).toEqual({ ok: true });
    expect(
      authorizeAgainstClient({
        request: parsed,
        registeredRedirects: ['http://127.0.0.1:3000/other'],
        clientRevoked: false,
        expectedResource: resource,
      }),
    ).toMatchObject({ redirect: false });
    expect(redirectUriError('http://192.168.1.20/callback')).toBeTruthy();
    expect(redirectUriError('https://claude.ai/callback')).toBeNull();
    expect(
      redirectUriIsRegistered('https://claude.ai/callback', ['https://claude.ai/callback/']),
    ).toBe(false);
    expect(redirectDestinationHost('http://127.0.0.1:3000/mcp-oauth-callback')).toBe(
      '127.0.0.1:3000',
    );
    expect(redirectDestinationHost('https://claude.ai/callback')).toBe('claude.ai');
    expect(redirectDestinationHost('javascript:alert(1)')).toBeNull();
  });

  it('fails a code exchange when the verifier does not match', () => {
    const failed = codeExchangeAllowed({
      codeFound: true,
      expired: false,
      used: false,
      clientIdMatches: true,
      redirectMatches: true,
      resourceMatches: true,
      verifierMatches: false,
    });
    expect('error' in failed && failed.error).toBe('invalid_grant');
  });

  it('rejects a public registration with a custom scheme', () => {
    expect(
      registrationError({
        clientName: 'Inspector',
        redirectUris: ['javascript:alert(1)'],
        grantTypes: ['authorization_code'],
        responseTypes: ['code'],
        authMethod: 'none',
        scope: '',
      }),
    ).toBeNull();
    expect(redirectUriError('javascript:alert(1)')).toBeTruthy();
  });

  const cursorRedirects = [
    CURSOR_DESKTOP_REDIRECT_URI,
    'https://www.cursor.com/agents/mcp/oauth/callback',
    'http://localhost:8787/callback',
  ] as const;

  it('registers the Cursor and Grok Bot redirect set together', () => {
    expect(redirectUrisError([...cursorRedirects])).toBeNull();
    expect(
      registrationError({
        clientName: 'Cursor',
        redirectUris: [...cursorRedirects],
        grantTypes: ['authorization_code', 'refresh_token'],
        responseTypes: ['code'],
        authMethod: 'none',
        scope: 'mcp:read',
      }),
    ).toBeNull();
    expect(redirectUrisError([...cursorRedirects, 'myapp://callback'])).toBeTruthy();
    expect(redirectDestinationLabel(CURSOR_DESKTOP_REDIRECT_URI)).toBe(
      'Cursor / Grok Bot desktop app',
    );
    expect(redirectDestinationHost(CURSOR_DESKTOP_REDIRECT_URI)).toBeNull();
    expect(redirectDestinationLabel('https://www.cursor.com/agents/mcp/oauth/callback')).toBe(
      'www.cursor.com',
    );
  });

  it('matches registered redirect URIs exactly and rejects other custom schemes', () => {
    for (const uri of cursorRedirects) {
      expect(redirectUriIsRegistered(uri, cursorRedirects)).toBe(true);
      expect(redirectUriIsRegistered(`${uri}/`, cursorRedirects)).toBe(false);
      expect(redirectUriIsRegistered(`${uri}?extra=1`, cursorRedirects)).toBe(false);
    }

    const params = authorizeQuery();
    params.set('redirect_uri', CURSOR_DESKTOP_REDIRECT_URI);
    const parsed = parseAuthorizeParams(params);
    if (!('clientId' in parsed)) throw new Error(parsed.description);
    expect(
      authorizeAgainstClient({
        request: parsed,
        registeredRedirects: cursorRedirects,
        clientRevoked: false,
        expectedResource: resource,
      }),
    ).toEqual({ ok: true });
    expect(
      authorizeAgainstClient({
        request: parsed,
        registeredRedirects: ['https://www.cursor.com/agents/mcp/oauth/callback'],
        clientRevoked: false,
        expectedResource: resource,
      }),
    ).toMatchObject({ redirect: false });

    const missingPkce = authorizeQuery();
    missingPkce.set('redirect_uri', CURSOR_DESKTOP_REDIRECT_URI);
    missingPkce.delete('code_challenge');
    expect(parseAuthorizeParams(missingPkce)).toMatchObject({ error: 'invalid_request' });

    expect(redirectUriError('https://claude.ai/callback')).toBeNull();
    expect(redirectUriError('http://localhost:8787/callback')).toBeNull();
    expect(redirectUriError('http://127.0.0.1:3000/callback')).toBeNull();
    expect(redirectUriError('http://[::1]/callback')).toBeNull();
    expect(redirectUriError('http://127.0.0.2/callback')).toBeTruthy();
    expect(redirectUriError('https://evil.com/callback#')).toBeTruthy();
    expect(redirectUriError(' https://evil.com/callback')).toBeTruthy();
    expect(redirectUriError('https://evil.com/callback\n')).toBeTruthy();
    expect(redirectUriError('https://evil.com/callback\r\nLocation: https://phish')).toBeTruthy();
    expect(redirectUriError('https://user:pass@evil.com/callback')).toBeTruthy();
    expect(redirectUriError('cursor://evil.example/oauth/callback')).toBeTruthy();
    expect(redirectUriError('myapp://callback')).toBeTruthy();
    expect(redirectUriError('javascript:alert(1)')).toBeTruthy();
    expect(redirectUriError('data:text/html,hi')).toBeTruthy();
    expect(redirectUriError('file:///etc/passwd')).toBeTruthy();
    expect(redirectUriError('vbscript:msgbox(1)')).toBeTruthy();
    expect(redirectUriError('cursor://user:pass@anysphere.cursor-mcp/oauth/callback')).toBeTruthy();
    expect(redirectUriError('cursor://anysphere.cursor-mcp/oauth/callback#frag')).toBeTruthy();
    expect(redirectUriError('CURSOR://anysphere.cursor-mcp/oauth/callback')).toBeTruthy();
    expect(redirectUriIsRegistered('cursor://evil.example/oauth/callback', cursorRedirects)).toBe(
      false,
    );
  });

  it('accepts only the apex host header', () => {
    expect(isApexHostHeader('lvh.me:3000', 'lvh.me:3000')).toBe(true);
    expect(isApexHostHeader('qa-residential.lvh.me:3000', 'lvh.me:3000')).toBe(false);
    expect(isApexHostHeader('admin.lvh.me:3000', 'lvh.me:3000')).toBe(false);
    expect(isApexHostHeader('cleanscheduler.com', 'cleanscheduler.com')).toBe(true);
    expect(isApexHostHeader('evil.cleanscheduler.com', 'cleanscheduler.com')).toBe(false);
  });
});
