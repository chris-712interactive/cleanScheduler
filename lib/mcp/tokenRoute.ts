import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { extractClaims } from '@/lib/auth/types';
import { mcpConnectionBlockReason } from '@/lib/mcp/access';
import { readBasicClient } from '@/lib/mcp/http';
import { mcpResourceUrl } from '@/lib/mcp/host';
import { hashOauthSecret, secretsMatch } from '@/lib/mcp/pkce';
import {
  codeExchangeAllowed,
  pkceOk,
  refreshDecision,
  type TokenFailureCode,
} from '@/lib/mcp/oauthLogic';
import {
  consumeAuthorizationCode,
  findAuthorizationCode,
  findClientById,
  findRefreshToken,
  issueTokensForCode,
  revokeGrant,
  rotateRefresh,
  type IssuedTokens,
  type McpClientRecord,
} from '@/lib/mcp/store';

type Db = SupabaseClient<Database>;

export type TokenFailure = { error: TokenFailureCode; description: string; status: number };

function clientCredentials(
  request: Request,
  body: URLSearchParams,
): { clientId: string; secret: string | null } | TokenFailure {
  const basic = readBasicClient(request);
  const bodyId = body.get('client_id')?.trim() ?? '';
  const bodySecret = body.get('client_secret');
  if (basic && bodyId && basic.clientId !== bodyId) {
    return { error: 'invalid_client', description: 'client_id does not match.', status: 401 };
  }
  const clientId = basic?.clientId || bodyId;
  if (!clientId) {
    return { error: 'invalid_client', description: 'client_id is required.', status: 401 };
  }
  const secret = basic?.secret ?? (bodySecret != null && bodySecret !== '' ? bodySecret : null);
  return { clientId, secret };
}

function authenticateClient(
  client: McpClientRecord | null,
  secret: string | null,
): TokenFailure | { ok: true } {
  if (!client || client.revoked) {
    return { error: 'invalid_client', description: 'Unknown client.', status: 401 };
  }
  if (client.authMethod === 'none') {
    if (secret) {
      return {
        error: 'invalid_client',
        description: 'This app does not use a client secret.',
        status: 401,
      };
    }
    return { ok: true };
  }
  if (!secret || !client.secretHash || !secretsMatch(hashOauthSecret(secret), client.secretHash)) {
    return { error: 'invalid_client', description: 'Client authentication failed.', status: 401 };
  }
  return { ok: true };
}

async function membershipStillActive(
  admin: Db,
  userId: string,
  tenantId: string,
): Promise<boolean> {
  const { data: userResult, error: userError } = await admin.auth.admin.getUserById(userId);
  if (userError || !userResult.user) return false;
  if (mcpConnectionBlockReason(extractClaims(userResult.user))) return false;
  const { data, error } = await admin
    .from('tenant_memberships')
    .select('tenant_id')
    .eq('user_id', userId)
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .maybeSingle();
  return !error && data?.tenant_id === tenantId;
}

export async function handleTokenRequest(
  admin: Db,
  request: Request,
  body: URLSearchParams,
): Promise<IssuedTokens | TokenFailure> {
  const credentials = clientCredentials(request, body);
  if ('error' in credentials) return credentials;
  const client = await findClientById(admin, credentials.clientId);
  const authenticated = authenticateClient(client, credentials.secret);
  if ('error' in authenticated || !client) {
    return 'error' in authenticated
      ? authenticated
      : { error: 'invalid_client', description: 'Unknown client.', status: 401 };
  }

  const resource = body.get('resource')?.trim() ?? '';
  if (resource !== mcpResourceUrl()) {
    return {
      error: 'invalid_target',
      description: 'resource must be the Clean Scheduler connector URL.',
      status: 400,
    };
  }

  const grantType = body.get('grant_type')?.trim() ?? '';
  if (grantType === 'authorization_code') return exchangeCode(admin, body, client, resource);
  if (grantType === 'refresh_token') return exchangeRefresh(admin, body, client, resource);
  return {
    error: 'unsupported_grant_type',
    description: 'Use authorization_code or refresh_token.',
    status: 400,
  };
}

async function exchangeCode(
  admin: Db,
  body: URLSearchParams,
  client: McpClientRecord,
  resource: string,
): Promise<IssuedTokens | TokenFailure> {
  const code = body.get('code')?.trim() ?? '';
  const redirectUri = body.get('redirect_uri')?.trim() ?? '';
  const verifier = body.get('code_verifier')?.trim() ?? '';
  if (!code || !redirectUri || !verifier) {
    return {
      error: 'invalid_request',
      description: 'code, redirect_uri, and code_verifier are required.',
      status: 400,
    };
  }
  const record = await findAuthorizationCode(admin, code);
  const allowed = codeExchangeAllowed({
    codeFound: Boolean(record),
    expired: record ? new Date(record.expiresAt).getTime() <= Date.now() : true,
    used: Boolean(record?.usedAt),
    clientIdMatches: record?.clientId === client.clientId,
    redirectMatches: record?.redirectUri === redirectUri,
    resourceMatches: record?.resource === resource,
    verifierMatches: record ? pkceOk(verifier, record.codeChallenge) : false,
  });
  if (!record || !('ok' in allowed)) {
    if (record && !record.usedAt) await consumeAuthorizationCode(admin, record.id);
    return 'ok' in allowed
      ? {
          error: 'invalid_grant',
          description: 'The authorization code is invalid or expired.',
          status: 400,
        }
      : { ...allowed, status: 400 };
  }
  const consumed = await consumeAuthorizationCode(admin, record.id);
  if (!consumed) {
    return {
      error: 'invalid_grant',
      description: 'The authorization code is invalid or expired.',
      status: 400,
    };
  }
  if (!(await membershipStillActive(admin, consumed.userId, consumed.tenantId))) {
    return {
      error: 'invalid_grant',
      description: 'This account cannot connect that workspace.',
      status: 400,
    };
  }
  return issueTokensForCode(admin, {
    clientRowId: client.id,
    userId: consumed.userId,
    tenantId: consumed.tenantId,
    resource,
    scope: consumed.scope,
  });
}

async function exchangeRefresh(
  admin: Db,
  body: URLSearchParams,
  client: McpClientRecord,
  resource: string,
): Promise<IssuedTokens | TokenFailure> {
  const refreshToken = body.get('refresh_token')?.trim() ?? '';
  if (!refreshToken) {
    return { error: 'invalid_request', description: 'refresh_token is required.', status: 400 };
  }
  const record = await findRefreshToken(admin, refreshToken);
  const decision = refreshDecision({
    found: Boolean(record),
    grantRevoked: Boolean(record?.grantRevoked),
    tokenRevoked: Boolean(record?.tokenRevoked),
    alreadyRotated: Boolean(record?.rotated),
    expired: record?.refreshExpiresAt
      ? new Date(record.refreshExpiresAt).getTime() <= Date.now()
      : true,
    clientIdMatches: record?.clientId === client.clientId,
    resourceMatches: record?.resource === resource,
  });
  if (!record || decision === 'reject') {
    return {
      error: 'invalid_grant',
      description: 'The refresh token is invalid or expired.',
      status: 400,
    };
  }
  if (decision === 'reuse_revoke') {
    await revokeGrant(admin, record.grantId);
    return {
      error: 'invalid_grant',
      description: 'The refresh token is invalid or expired.',
      status: 400,
    };
  }
  if (!(await membershipStillActive(admin, record.userId, record.tenantId))) {
    await revokeGrant(admin, record.grantId);
    return {
      error: 'invalid_grant',
      description: 'This account cannot connect that workspace.',
      status: 400,
    };
  }
  const issued = await rotateRefresh(admin, {
    tokenId: record.tokenId,
    grantId: record.grantId,
    userId: record.userId,
    tenantId: record.tenantId,
  });
  if (!issued) {
    return {
      error: 'invalid_grant',
      description: 'The refresh token is invalid or expired.',
      status: 400,
    };
  }
  return issued;
}

export function tokenJson(issued: IssuedTokens): Record<string, string | number> {
  return {
    access_token: issued.accessToken,
    token_type: 'Bearer',
    expires_in: issued.expiresIn,
    refresh_token: issued.refreshToken,
    scope: issued.scope,
  };
}
