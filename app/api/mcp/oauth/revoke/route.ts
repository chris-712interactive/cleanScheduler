import { MCP_RATE_LIMITS } from '@/lib/mcp/constants';
import { asMcpError, guardMcpRequest, noStore, oauthError, readBasicClient } from '@/lib/mcp/http';
import { hashOauthSecret, secretsMatch } from '@/lib/mcp/pkce';
import { findClientById, revokePresentedToken } from '@/lib/mcp/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const guarded = await guardMcpRequest(request, MCP_RATE_LIMITS.token);
  if (guarded instanceof Response) return guarded;
  const text = await request.text();
  if (text.length > 16_000) {
    return oauthError(413, 'invalid_request', 'The revocation request is too large.');
  }
  const body = new URLSearchParams(text);
  const basic = readBasicClient(request);
  const clientId = basic?.clientId || body.get('client_id')?.trim() || '';
  const secret = basic?.secret ?? (body.get('client_secret') || null);
  const token = body.get('token')?.trim() ?? '';
  if (!clientId || !token) {
    return new Response(null, { status: 200, headers: noStore });
  }
  try {
    const client = await findClientById(guarded.admin, clientId);
    if (!client || client.revoked) return oauthError(401, 'invalid_client', 'Unknown client.');
    if (client.authMethod === 'none') {
      if (secret)
        return oauthError(401, 'invalid_client', 'This app does not use a client secret.');
    } else if (
      !secret ||
      !client.secretHash ||
      !secretsMatch(hashOauthSecret(secret), client.secretHash)
    ) {
      return oauthError(401, 'invalid_client', 'Client authentication failed.');
    }
    await revokePresentedToken(guarded.admin, token);
    return new Response(null, { status: 200, headers: noStore });
  } catch (error) {
    return asMcpError(error);
  }
}
