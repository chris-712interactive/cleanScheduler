import { NextResponse } from 'next/server';
import { readJsonObject, withTenantApiWriteAuth } from '@/lib/integrations/tenantPublicApi';
import {
  executeTenantApiWrite,
  type TenantApiWriteAction,
} from '@/lib/integrations/tenantApiWrites';

export async function handleTenantApiWrite(
  request: Request,
  action: TenantApiWriteAction,
  recordId?: string,
): Promise<Response> {
  return withTenantApiWriteAuth(request, async ({ tenantId, apiKeyId, admin }) => {
    const body = await readJsonObject(request);
    if ('error' in body) {
      return NextResponse.json({ error: body.error }, { status: 400 });
    }
    const result = await executeTenantApiWrite({
      admin,
      tenantId,
      apiKeyId,
      action,
      request,
      body,
      recordId,
    });
    return NextResponse.json(result.body, { status: result.status });
  });
}
