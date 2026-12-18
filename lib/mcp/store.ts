import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AUTH_CODE_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
} from '@/lib/mcp/constants';
import { storedGrantScope, type McpGrantScope } from '@/lib/mcp/scopes';
import { hashOauthSecret } from '@/lib/mcp/pkce';

type Db = SupabaseClient<Database>;
type DbError = { message: string; code?: string } | null;
type Row = Record<string, unknown>;

type Filter = PromiseLike<{ data: Row[] | null; error: DbError }> & {
  eq(column: string, value: string | boolean | null): Filter;
  is(column: string, value: null): Filter;
  in(column: string, values: string[]): Filter;
  order(column: string, options: { ascending: boolean }): Filter;
  limit(count: number): Filter;
  select(columns: string): Filter;
  maybeSingle(): Promise<{ data: Row | null; error: DbError }>;
};

type Table = {
  select(columns: string): Filter;
  insert(row: Row): {
    select(columns: string): {
      maybeSingle(): Promise<{ data: Row | null; error: DbError }>;
      single(): Promise<{ data: Row | null; error: DbError }>;
    };
  };
  update(row: Row): Filter;
};

/**
 * MCP OAuth tables are not in the generated Database type until 0146 is applied
 * and `npm run db:types` is run. This cast is limited to those four tables.
 */
function tables(admin: Db) {
  return admin as unknown as { from(name: string): Table };
}

export function mcpTableMissing(error: DbError): boolean {
  if (!error) return false;
  const message = error.message.toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    message.includes('mcp_oauth') ||
    message.includes('mcp_write_requests') ||
    message.includes('schema cache')
  );
}

export type McpClientRecord = {
  id: string;
  clientId: string;
  clientName: string;
  redirectUris: string[];
  authMethod: 'none' | 'client_secret_post' | 'client_secret_basic';
  secretHash: string | null;
  revoked: boolean;
};

function asClient(row: Row | null): McpClientRecord | null {
  if (!row) return null;
  const method = String(row.token_endpoint_auth_method);
  if (method !== 'none' && method !== 'client_secret_post' && method !== 'client_secret_basic') {
    return null;
  }
  return {
    id: String(row.id),
    clientId: String(row.client_id),
    clientName: String(row.client_name),
    redirectUris: Array.isArray(row.redirect_uris) ? row.redirect_uris.map(String) : [],
    authMethod: method,
    secretHash: row.client_secret_hash ? String(row.client_secret_hash) : null,
    revoked: Boolean(row.revoked_at),
  };
}

export async function findClientById(admin: Db, clientId: string): Promise<McpClientRecord | null> {
  const { data, error } = await tables(admin)
    .from('mcp_oauth_clients')
    .select(
      'id, client_id, client_name, redirect_uris, token_endpoint_auth_method, client_secret_hash, revoked_at',
    )
    .eq('client_id', clientId)
    .maybeSingle();
  if (error) throw error;
  return asClient(data);
}

export async function insertClient(
  admin: Db,
  input: {
    clientName: string;
    redirectUris: string[];
    authMethod: McpClientRecord['authMethod'];
  },
): Promise<{ client: McpClientRecord; clientSecret: string | null }> {
  const clientId = `mcp_${randomBytes(24).toString('base64url')}`;
  const clientSecret =
    input.authMethod === 'none' ? null : `csmcps_${randomBytes(32).toString('base64url')}`;
  const { data, error } = await tables(admin)
    .from('mcp_oauth_clients')
    .insert({
      client_id: clientId,
      client_name: input.clientName.trim(),
      redirect_uris: input.redirectUris,
      token_endpoint_auth_method: input.authMethod,
      client_secret_hash: clientSecret ? hashOauthSecret(clientSecret) : null,
    })
    .select(
      'id, client_id, client_name, redirect_uris, token_endpoint_auth_method, client_secret_hash, revoked_at',
    )
    .single();
  if (error || !data) throw error ?? new Error('Could not register the app.');
  const client = asClient(data);
  if (!client) throw new Error('Could not register the app.');
  return { client, clientSecret };
}

export async function insertAuthorizationCode(
  admin: Db,
  input: {
    clientId: string;
    userId: string;
    tenantId: string;
    redirectUri: string;
    codeChallenge: string;
    resource: string;
    scope: McpGrantScope;
  },
): Promise<string> {
  const code = `csmcpc_${randomBytes(32).toString('base64url')}`;
  const expires = new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000).toISOString();
  const { error } = await tables(admin)
    .from('mcp_oauth_authorization_codes')
    .insert({
      code_hash: hashOauthSecret(code),
      client_id: input.clientId,
      user_id: input.userId,
      tenant_id: input.tenantId,
      redirect_uri: input.redirectUri,
      code_challenge: input.codeChallenge,
      code_challenge_method: 'S256',
      resource: input.resource,
      scope: input.scope,
      expires_at: expires,
    })
    .select('id')
    .single();
  if (error) throw error;
  return code;
}

export type AuthorizationCodeRecord = {
  id: string;
  clientId: string;
  userId: string;
  tenantId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scope: McpGrantScope;
  expiresAt: string;
  usedAt: string | null;
};

function asCode(row: Row): AuthorizationCodeRecord | null {
  const scope = storedGrantScope(row.scope);
  if (!scope) return null;
  return {
    id: String(row.id),
    clientId: String(row.client_id),
    userId: String(row.user_id),
    tenantId: String(row.tenant_id),
    redirectUri: String(row.redirect_uri),
    codeChallenge: String(row.code_challenge),
    resource: String(row.resource),
    scope,
    expiresAt: String(row.expires_at),
    usedAt: row.used_at ? String(row.used_at) : null,
  };
}

export async function findAuthorizationCode(
  admin: Db,
  code: string,
): Promise<AuthorizationCodeRecord | null> {
  const { data, error } = await tables(admin)
    .from('mcp_oauth_authorization_codes')
    .select(
      'id, client_id, user_id, tenant_id, redirect_uri, code_challenge, resource, scope, expires_at, used_at',
    )
    .eq('code_hash', hashOauthSecret(code))
    .maybeSingle();
  if (error) throw error;
  return data ? asCode(data) : null;
}

/** Marks a code used. Returns the row only when this call won the single-use update. */
export async function consumeAuthorizationCode(
  admin: Db,
  codeId: string,
): Promise<AuthorizationCodeRecord | null> {
  const { data, error } = await tables(admin)
    .from('mcp_oauth_authorization_codes')
    .update({ used_at: new Date().toISOString() })
    .eq('id', codeId)
    .is('used_at', null)
    .select(
      'id, client_id, user_id, tenant_id, redirect_uri, code_challenge, resource, scope, expires_at, used_at',
    )
    .maybeSingle();
  if (error) throw error;
  return data ? asCode(data) : null;
}

export type IssuedTokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  grantId: string;
  tenantId: string;
  userId: string;
  scope: McpGrantScope;
};

async function activeGrant(
  admin: Db,
  input: { clientRowId: string; userId: string; tenantId: string; resource: string },
): Promise<{ id: string; userId: string; tenantId: string; scope: McpGrantScope } | null> {
  const { data, error } = await tables(admin)
    .from('mcp_oauth_grants')
    .select('id, user_id, tenant_id, scope, revoked_at')
    .eq('client_row_id', input.clientRowId)
    .eq('user_id', input.userId)
    .eq('tenant_id', input.tenantId)
    .is('revoked_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const scope = storedGrantScope(data.scope);
  if (!scope) return null;
  return {
    id: String(data.id),
    userId: String(data.user_id),
    tenantId: String(data.tenant_id),
    scope,
  };
}

async function ensureGrant(
  admin: Db,
  input: {
    clientRowId: string;
    userId: string;
    tenantId: string;
    resource: string;
    scope: McpGrantScope;
  },
): Promise<{ id: string; userId: string; tenantId: string; scope: McpGrantScope }> {
  const existing = await activeGrant(admin, input);
  if (existing) {
    if (existing.scope !== input.scope) {
      const { error } = await tables(admin)
        .from('mcp_oauth_grants')
        .update({ scope: input.scope })
        .eq('id', existing.id)
        .eq('tenant_id', input.tenantId)
        .is('revoked_at', null)
        .select('id')
        .maybeSingle();
      if (error) throw error;
    }
    return { ...existing, scope: input.scope };
  }
  const { data, error } = await tables(admin)
    .from('mcp_oauth_grants')
    .insert({
      client_row_id: input.clientRowId,
      user_id: input.userId,
      tenant_id: input.tenantId,
      scope: input.scope,
      resource: input.resource,
    })
    .select('id, user_id, tenant_id')
    .maybeSingle();
  if (data) {
    return {
      id: String(data.id),
      userId: String(data.user_id),
      tenantId: String(data.tenant_id),
      scope: input.scope,
    };
  }
  const again = await activeGrant(admin, input);
  if (again) return again;
  throw error ?? new Error('Could not save the connection.');
}

async function insertTokenPair(
  admin: Db,
  grant: { id: string; userId: string; tenantId: string; scope: McpGrantScope },
): Promise<IssuedTokens> {
  const accessToken = `csmcp_${randomBytes(32).toString('base64url')}`;
  const refreshToken = `csmcpr_${randomBytes(32).toString('base64url')}`;
  const now = Date.now();
  const { error } = await tables(admin)
    .from('mcp_oauth_tokens')
    .insert({
      grant_id: grant.id,
      access_token_hash: hashOauthSecret(accessToken),
      refresh_token_hash: hashOauthSecret(refreshToken),
      access_expires_at: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString(),
      refresh_expires_at: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString(),
    })
    .select('id')
    .single();
  if (error) throw error;
  return {
    accessToken,
    refreshToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    grantId: grant.id,
    tenantId: grant.tenantId,
    userId: grant.userId,
    scope: grant.scope,
  };
}

export async function issueTokensForCode(
  admin: Db,
  input: {
    clientRowId: string;
    userId: string;
    tenantId: string;
    resource: string;
    scope: McpGrantScope;
  },
): Promise<IssuedTokens> {
  const grant = await ensureGrant(admin, input);
  return insertTokenPair(admin, grant);
}

export type AccessTokenContext = {
  tokenId: string;
  grantId: string;
  userId: string;
  tenantId: string;
  resource: string;
  clientId: string;
  scope: McpGrantScope;
  accessExpiresAt: string;
  tokenRevoked: boolean;
  grantRevoked: boolean;
};

export async function findAccessToken(
  admin: Db,
  accessToken: string,
): Promise<AccessTokenContext | null> {
  const { data: token, error } = await tables(admin)
    .from('mcp_oauth_tokens')
    .select('id, grant_id, access_expires_at, revoked_at')
    .eq('access_token_hash', hashOauthSecret(accessToken))
    .maybeSingle();
  if (error) throw error;
  if (!token) return null;
  return loadTokenContext(admin, token, true);
}

export type RefreshTokenContext = AccessTokenContext & {
  refreshExpiresAt: string | null;
  rotated: boolean;
  clientRowId: string;
};

export async function findRefreshToken(
  admin: Db,
  refreshToken: string,
): Promise<RefreshTokenContext | null> {
  const { data: token, error } = await tables(admin)
    .from('mcp_oauth_tokens')
    .select('id, grant_id, access_expires_at, refresh_expires_at, revoked_at, rotated_at')
    .eq('refresh_token_hash', hashOauthSecret(refreshToken))
    .maybeSingle();
  if (error) throw error;
  if (!token) return null;
  const context = await loadTokenContext(admin, token, false);
  if (!context) return null;
  return {
    ...context,
    refreshExpiresAt: token.refresh_expires_at ? String(token.refresh_expires_at) : null,
    rotated: Boolean(token.rotated_at),
    clientRowId: context.clientRowId,
  };
}

async function loadTokenContext(
  admin: Db,
  token: Row,
  accessRevokedFromColumn: boolean,
): Promise<(AccessTokenContext & { clientRowId: string }) | null> {
  const { data: grant, error } = await tables(admin)
    .from('mcp_oauth_grants')
    .select('id, user_id, tenant_id, resource, scope, revoked_at, client_row_id')
    .eq('id', String(token.grant_id))
    .maybeSingle();
  if (error) throw error;
  if (!grant) return null;
  const { data: client, error: clientError } = await tables(admin)
    .from('mcp_oauth_clients')
    .select('client_id')
    .eq('id', String(grant.client_row_id))
    .maybeSingle();
  if (clientError) throw clientError;
  if (!client) return null;
  const scope = storedGrantScope(grant.scope);
  if (!scope) return null;
  return {
    tokenId: String(token.id),
    grantId: String(grant.id),
    userId: String(grant.user_id),
    tenantId: String(grant.tenant_id),
    resource: String(grant.resource),
    scope,
    clientId: String(client.client_id),
    clientRowId: String(grant.client_row_id),
    accessExpiresAt: String(token.access_expires_at),
    tokenRevoked: accessRevokedFromColumn ? Boolean(token.revoked_at) : Boolean(token.revoked_at),
    grantRevoked: Boolean(grant.revoked_at),
  };
}

/** Compare-and-set. False when another request already rotated this refresh token. */
export async function markRefreshRotated(admin: Db, tokenId: string): Promise<boolean> {
  const { data, error } = await tables(admin)
    .from('mcp_oauth_tokens')
    .update({ rotated_at: new Date().toISOString(), revoked_at: new Date().toISOString() })
    .eq('id', tokenId)
    .is('rotated_at', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function revokeGrant(admin: Db, grantId: string): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await tables(admin)
    .from('mcp_oauth_grants')
    .update({ revoked_at: now })
    .eq('id', grantId)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  const { error: tokenError } = await tables(admin)
    .from('mcp_oauth_tokens')
    .update({ revoked_at: now })
    .eq('grant_id', grantId)
    .select('id');
  if (tokenError) throw tokenError;
}

export async function revokeGrantForTenant(
  admin: Db,
  input: { grantId: string; tenantId: string },
): Promise<boolean> {
  const { data, error } = await tables(admin)
    .from('mcp_oauth_grants')
    .select('id')
    .eq('id', input.grantId)
    .eq('tenant_id', input.tenantId)
    .is('revoked_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;
  await revokeGrant(admin, input.grantId);
  return true;
}

export async function touchGrant(admin: Db, grantId: string): Promise<void> {
  const { error } = await tables(admin)
    .from('mcp_oauth_grants')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', grantId)
    .select('id')
    .maybeSingle();
  if (error) throw error;
}

export async function rotateRefresh(
  admin: Db,
  input: { tokenId: string; grantId: string; userId: string; tenantId: string },
): Promise<IssuedTokens | null> {
  const won = await markRefreshRotated(admin, input.tokenId);
  if (!won) {
    await revokeGrant(admin, input.grantId);
    return null;
  }
  const { data: grant, error } = await tables(admin)
    .from('mcp_oauth_grants')
    .select('scope')
    .eq('id', input.grantId)
    .maybeSingle();
  if (error) throw error;
  const scope = storedGrantScope(grant?.scope);
  if (!scope) return null;
  return insertTokenPair(admin, {
    id: input.grantId,
    userId: input.userId,
    tenantId: input.tenantId,
    scope,
  });
}

export type ConnectedApp = {
  grantId: string;
  clientName: string;
  userId: string;
  scope: McpGrantScope;
  createdAt: string;
  lastUsedAt: string | null;
};

export async function listConnectedApps(admin: Db, tenantId: string): Promise<ConnectedApp[]> {
  const { data, error } = await tables(admin)
    .from('mcp_oauth_grants')
    .select('id, client_row_id, user_id, scope, created_at, last_used_at')
    .eq('tenant_id', tenantId)
    .is('revoked_at', null)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  const grants = data ?? [];
  const clientIds = [...new Set(grants.map((row) => String(row.client_row_id)))];
  const names = new Map<string, string>();
  if (clientIds.length > 0) {
    const { data: clients, error: clientError } = await tables(admin)
      .from('mcp_oauth_clients')
      .select('id, client_name')
      .in('id', clientIds);
    if (clientError) throw clientError;
    for (const client of clients ?? []) names.set(String(client.id), String(client.client_name));
  }
  return grants.flatMap((row) => {
    const scope = storedGrantScope(row.scope);
    if (!scope) return [];
    return [
      {
        grantId: String(row.id),
        clientName: names.get(String(row.client_row_id)) ?? 'AI app',
        userId: String(row.user_id),
        scope,
        createdAt: String(row.created_at),
        lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
      },
    ];
  });
}

export async function revokePresentedToken(admin: Db, token: string): Promise<void> {
  const access = await findAccessToken(admin, token);
  if (access) {
    await revokeGrant(admin, access.grantId);
    return;
  }
  const refresh = await findRefreshToken(admin, token);
  if (refresh) await revokeGrant(admin, refresh.grantId);
}
