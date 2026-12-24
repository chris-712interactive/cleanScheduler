import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { authenticateTenantApiRequest } from '@/lib/integrations/authenticateTenantApiRequest';

export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export function parseApiListParams(url: URL): { limit: number; offset: number } {
  const limitRaw = Number(url.searchParams.get('limit') ?? DEFAULT_LIMIT);
  const offsetRaw = Number(url.searchParams.get('offset') ?? 0);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(1, Math.floor(limitRaw)), MAX_LIMIT)
    : DEFAULT_LIMIT;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
  return { limit, offset };
}

export async function withTenantApiAuth(
  request: Request,
  handler: (ctx: {
    tenantId: string;
    apiKeyId: string;
    allowWrites: boolean;
    admin: ReturnType<typeof createAdminClient>;
  }) => Promise<Response>,
): Promise<Response> {
  const admin = createAdminClient();
  const auth = await authenticateTenantApiRequest(admin, request);
  if ('error' in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    return await handler({
      tenantId: auth.tenantId,
      apiKeyId: auth.apiKeyId,
      allowWrites: auth.allowWrites,
      admin,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Request failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function withTenantApiWriteAuth(
  request: Request,
  handler: (ctx: {
    tenantId: string;
    apiKeyId: string;
    admin: ReturnType<typeof createAdminClient>;
  }) => Promise<Response>,
): Promise<Response> {
  return withTenantApiAuth(request, async (ctx) => {
    if (!ctx.allowWrites) {
      return NextResponse.json(
        {
          error:
            'This API key is read-only. Turn on write access for the key in Settings → Integrations.',
        },
        { status: 403 },
      );
    }
    return handler({ tenantId: ctx.tenantId, apiKeyId: ctx.apiKeyId, admin: ctx.admin });
  });
}

export async function readJsonObject(
  request: Request,
): Promise<Record<string, unknown> | { error: string }> {
  try {
    const body = (await request.json()) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { error: 'Send a JSON object.' };
    }
    return body as Record<string, unknown>;
  } catch {
    return { error: 'Send a JSON object.' };
  }
}
