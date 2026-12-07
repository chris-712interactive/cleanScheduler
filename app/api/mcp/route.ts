import { MCP_RATE_LIMITS } from '@/lib/mcp/constants';
import { resolveMcpActor } from '@/lib/mcp/actor';
import { mcpResourceUrl } from '@/lib/mcp/host';
import {
  bearerToken,
  guardMcpRequest,
  migrationRequiredResponse,
  noStore,
  rateLimitedResponse,
  unauthorized,
} from '@/lib/mcp/http';
import { hashOauthSecret } from '@/lib/mcp/pkce';
import { consumeRateLimit } from '@/lib/mcp/rateLimit';
import { handleMcpTransport } from '@/lib/mcp/server';
import { mcpTableMissing } from '@/lib/mcp/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(request: Request): Promise<Response> {
  const guarded = await guardMcpRequest(request, MCP_RATE_LIMITS.http);
  if (guarded instanceof Response) return guarded;
  const token = bearerToken(request);
  if (!token) return unauthorized('invalid_request');

  const perToken = await consumeRateLimit(guarded.admin, {
    scope: 'mcp_token_use',
    key: hashOauthSecret(token).slice(0, 32),
    limit: MCP_RATE_LIMITS.http.limit,
    windowSeconds: MCP_RATE_LIMITS.http.windowSeconds,
  });
  if (perToken === 'limited') return rateLimitedResponse();
  if (perToken === 'unavailable') return migrationRequiredResponse();

  const resolved = await resolveMcpActor(guarded.admin, {
    accessToken: token,
    resource: mcpResourceUrl(),
  });
  if (!resolved.ok) {
    if (resolved.status === 503) return migrationRequiredResponse();
    if (resolved.status === 403) {
      return Response.json(
        { error: 'forbidden' },
        {
          status: 403,
          headers: { ...noStore, 'www-authenticate': 'Bearer error="insufficient_scope"' },
        },
      );
    }
    return unauthorized('invalid_token');
  }

  try {
    return await handleMcpTransport(request, guarded.admin, resolved.actor);
  } catch (error) {
    if (error && typeof error === 'object' && 'message' in error) {
      const message = String((error as { message: string }).message);
      const code = 'code' in error ? String((error as { code?: string }).code ?? '') : '';
      if (mcpTableMissing({ message, code })) return migrationRequiredResponse();
    }
    return Response.json({ error: 'server_error' }, { status: 500, headers: noStore });
  }
}

function methodNotAllowed(): Response {
  return new Response(null, {
    status: 405,
    headers: { ...noStore, allow: 'POST, OPTIONS' },
  });
}

export const POST = handle;
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;

export function OPTIONS(): Response {
  return new Response(null, {
    status: 204,
    headers: { ...noStore, allow: 'POST, OPTIONS' },
  });
}
