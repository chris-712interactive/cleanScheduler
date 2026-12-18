import { publicEnv } from '@/lib/env';
import { apexOrigin, isApexHostHeader, mcpResourceUrl } from '@/lib/mcp/host';
import { MCP_SCOPE } from '@/lib/mcp/constants';
import { MCP_SCOPE_TOKENS, MCP_WRITE_SCOPE } from '@/lib/mcp/scopes';
import { consumeRateLimit, clientAddress } from '@/lib/mcp/rateLimit';
import { createAdminClient } from '@/lib/supabase/server';
import { mcpTableMissing } from '@/lib/mcp/store';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

export const noStore = { 'cache-control': 'no-store' } as const;

export function apexHost(): string {
  return publicEnv.NEXT_PUBLIC_APP_DOMAIN;
}

export function requestOnApex(request: Request): boolean {
  return isApexHostHeader(request.headers.get('host'), apexHost());
}

export function oauthError(
  status: number,
  error: string,
  description: string,
  extraHeaders?: HeadersInit,
): Response {
  return Response.json(
    { error, error_description: description },
    { status, headers: { ...noStore, ...Object.fromEntries(new Headers(extraHeaders)) } },
  );
}

export function migrationRequiredResponse(): Response {
  return oauthError(
    503,
    'temporarily_unavailable',
    'Apply migration 0146_mcp_oauth.sql before using the connector.',
  );
}

export function rateLimitedResponse(): Response {
  return oauthError(429, 'slow_down', 'Too many connector requests. Try again shortly.', {
    'retry-after': '60',
  });
}

export async function guardMcpRequest(
  request: Request,
  limit: { scope: string; limit: number; windowSeconds: number },
): Promise<{ admin: SupabaseClient<Database> } | Response> {
  if (!requestOnApex(request)) {
    return new Response(null, { status: 404, headers: noStore });
  }
  const admin = createAdminClient();
  const decision = await consumeRateLimit(admin, {
    scope: limit.scope,
    key: clientAddress(request),
    limit: limit.limit,
    windowSeconds: limit.windowSeconds,
  });
  if (decision === 'limited') return rateLimitedResponse();
  if (decision === 'unavailable') return migrationRequiredResponse();
  return { admin };
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization')?.trim() ?? '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export function wwwAuthenticate(error: 'invalid_token' | 'invalid_request'): string {
  const metadata = `${apexOrigin()}/.well-known/oauth-protected-resource`;
  return `Bearer realm="clean-scheduler", error="${error}", resource_metadata="${metadata}", scope="${MCP_SCOPE}"`;
}

export function insufficientScopeResponse(resourceMetadata: string): Response {
  return Response.json(
    {
      error: 'insufficient_scope',
      error_description: 'This connection has mcp:read only. Write tools need mcp:write.',
    },
    {
      status: 403,
      headers: {
        ...noStore,
        'www-authenticate': `Bearer realm="clean-scheduler", error="insufficient_scope", resource_metadata="${resourceMetadata}", scope="${MCP_WRITE_SCOPE}"`,
      },
    },
  );
}

export function unauthorized(
  error: 'invalid_token' | 'invalid_request' = 'invalid_token',
): Response {
  return Response.json(
    { error: 'unauthorized' },
    { status: 401, headers: { ...noStore, 'www-authenticate': wwwAuthenticate(error) } },
  );
}

export function protectedResourceMetadata() {
  const origin = apexOrigin();
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: [...MCP_SCOPE_TOKENS],
    bearer_methods_supported: ['header'],
    resource_name: 'Clean Scheduler',
  };
}

export function authorizationServerMetadata() {
  const origin = apexOrigin();
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/mcp/authorize`,
    token_endpoint: `${origin}/api/mcp/oauth/token`,
    registration_endpoint: `${origin}/api/mcp/oauth/register`,
    revocation_endpoint: `${origin}/api/mcp/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: [
      'none',
      'client_secret_post',
      'client_secret_basic',
    ],
    scopes_supported: [...MCP_SCOPE_TOKENS],
  };
}

export function asMcpError(error: unknown): Response {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String((error as { message: string }).message);
    const code = 'code' in error ? String((error as { code?: string }).code ?? '') : '';
    if (mcpTableMissing({ message, code })) return migrationRequiredResponse();
  }
  return oauthError(500, 'server_error', 'The connector could not complete that request.');
}

export function readBasicClient(request: Request): { clientId: string; secret: string } | null {
  const header = request.headers.get('authorization')?.trim() ?? '';
  if (!header.toLowerCase().startsWith('basic ')) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
  } catch {
    return null;
  }
  const split = decoded.indexOf(':');
  if (split <= 0) return null;
  const clientId = decodeURIComponent(decoded.slice(0, split));
  const secret = decodeURIComponent(decoded.slice(split + 1));
  if (!clientId) return null;
  return { clientId, secret };
}
