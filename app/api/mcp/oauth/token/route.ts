import { MCP_RATE_LIMITS } from '@/lib/mcp/constants';
import { asMcpError, guardMcpRequest, noStore, oauthError } from '@/lib/mcp/http';
import { handleTokenRequest, tokenJson } from '@/lib/mcp/tokenRoute';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const guarded = await guardMcpRequest(request, MCP_RATE_LIMITS.token);
  if (guarded instanceof Response) return guarded;
  const text = await request.text();
  if (text.length > 16_000) {
    return oauthError(413, 'invalid_request', 'The token request is too large.');
  }
  try {
    const result = await handleTokenRequest(guarded.admin, request, new URLSearchParams(text));
    if ('error' in result) return oauthError(result.status, result.error, result.description);
    return Response.json(tokenJson(result), { headers: noStore });
  } catch (error) {
    return asMcpError(error);
  }
}
