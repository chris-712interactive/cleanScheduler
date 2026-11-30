import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { trustedClientIp } from '@/lib/booking/bookingGuards';
import { lookupPublicPropertyRecord } from '@/lib/booking/propertyRecordLookup';
import { serverEnv } from '@/lib/env';
import { getPortalContext } from '@/lib/portal';
import { createAdminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

export async function POST(request: Request) {
  const portal = await getPortalContext();
  const body = await request.json().catch(() => null);
  const headerList = await headers();
  const result = await lookupPublicPropertyRecord({
    portalKind: portal.kind,
    portalSlug: 'tenantSlug' in portal ? (portal.tenantSlug ?? null) : null,
    body,
    clientKey: trustedClientIp(headerList),
    admin: createAdminClient(),
    apiKey: serverEnv.RENTCAST_API_KEY,
  });
  return NextResponse.json(result.body, { status: result.status });
}
