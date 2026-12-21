import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/auth/session';
import { trustedClientIp } from '@/lib/booking/bookingGuards';
import { callerMayUseInstantBooking } from '@/lib/booking/hybridInstantBooking';
import { lookupPublicPropertyRecord } from '@/lib/booking/propertyRecordLookup';
import { publicBookingModeFromRow } from '@/lib/booking/publicBookingMode';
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
  const admin = createAdminClient();
  const tenantSlug = 'tenantSlug' in portal ? (portal.tenantSlug ?? null) : null;
  let instantBookingOpen = true;
  if (portal.kind === 'site' && tenantSlug) {
    const { data: tenant } = await admin
      .from('tenants')
      .select('id')
      .eq('slug', tenantSlug)
      .maybeSingle();
    if (tenant) {
      const { data: ops } = await admin
        .from('tenant_operational_settings')
        .select('public_booking_mode, public_booking_request_enabled')
        .eq('tenant_id', tenant.id)
        .maybeSingle();
      const mode = publicBookingModeFromRow(ops);
      if (mode === 'hybrid') {
        const auth = await getAuthContext();
        const access = await callerMayUseInstantBooking(admin, {
          mode,
          tenantId: tenant.id,
          actor: { userId: auth?.user.id ?? null, appRole: auth?.claims.appRole ?? null },
        });
        instantBookingOpen = access.allowed;
      }
    }
  }
  const result = await lookupPublicPropertyRecord({
    portalKind: portal.kind,
    portalSlug: tenantSlug,
    body,
    clientKey: trustedClientIp(headerList),
    admin,
    apiKey: serverEnv.RENTCAST_API_KEY,
    instantBookingOpen,
  });
  return NextResponse.json(result.body, { status: result.status });
}
