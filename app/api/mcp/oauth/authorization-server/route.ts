import { MCP_RATE_LIMITS } from '@/lib/mcp/constants';
import { authorizationServerMetadata, guardMcpRequest, noStore } from '@/lib/mcp/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const guarded = await guardMcpRequest(request, MCP_RATE_LIMITS.http);
  if (guarded instanceof Response) return guarded;
  return Response.json(authorizationServerMetadata(), { headers: noStore });
}
