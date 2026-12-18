import { MCP_RATE_LIMITS } from '@/lib/mcp/constants';
import { parseRequestedScope } from '@/lib/mcp/scopes';
import { asMcpError, guardMcpRequest, noStore, oauthError } from '@/lib/mcp/http';
import { clientAuthMethodAllowed, registrationError } from '@/lib/mcp/oauthLogic';
import { redirectUrisError } from '@/lib/mcp/redirectUri';
import { insertClient } from '@/lib/mcp/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const guarded = await guardMcpRequest(request, MCP_RATE_LIMITS.register);
  if (guarded instanceof Response) return guarded;
  const text = await request.text();
  if (text.length > 16_000) {
    return oauthError(413, 'invalid_client_metadata', 'The registration request is too large.');
  }
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return oauthError(400, 'invalid_client_metadata', 'Registration body must be a JSON object.');
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return oauthError(400, 'invalid_client_metadata', 'Registration body must be JSON.');
  }

  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  const grantTypes = Array.isArray(body.grant_types)
    ? body.grant_types.map(String)
    : ['authorization_code', 'refresh_token'];
  const responseTypes = Array.isArray(body.response_types)
    ? body.response_types.map(String)
    : ['code'];
  const authMethod =
    typeof body.token_endpoint_auth_method === 'string' ? body.token_endpoint_auth_method : 'none';
  const scope = typeof body.scope === 'string' ? body.scope.trim() : '';
  const registeredScope = parseRequestedScope(scope);
  const clientName = typeof body.client_name === 'string' ? body.client_name : '';
  const metadataError = registrationError({
    clientName,
    redirectUris,
    grantTypes,
    responseTypes,
    authMethod,
    scope,
  });
  if (metadataError || !clientAuthMethodAllowed(authMethod)) {
    return oauthError(
      400,
      'invalid_client_metadata',
      metadataError ?? 'Unsupported client metadata.',
    );
  }
  const uriError = redirectUrisError(redirectUris);
  if (uriError) return oauthError(400, 'invalid_redirect_uri', uriError);

  try {
    const created = await insertClient(guarded.admin, {
      clientName,
      redirectUris,
      authMethod,
    });
    return Response.json(
      {
        client_id: created.client.clientId,
        client_secret: created.clientSecret ?? undefined,
        client_name: created.client.clientName,
        redirect_uris: created.client.redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: created.client.authMethod,
        scope: registeredScope.ok ? registeredScope.scope : scope,
        client_id_issued_at: Math.floor(Date.now() / 1000),
      },
      { status: 201, headers: noStore },
    );
  } catch (error) {
    return asMcpError(error);
  }
}
