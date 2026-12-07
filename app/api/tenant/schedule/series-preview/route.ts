import { NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/auth/session';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getPortalContext } from '@/lib/portal';
import { previewVisitSeriesChange } from '@/lib/schedule/previewVisitSeriesChange';
import { createAdminClient } from '@/lib/supabase/server';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const { tenantSlug } = await getPortalContext();
  if (!tenantSlug) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const auth = await getAuthContext();
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const visitId = (url.searchParams.get('visit_id') ?? '').trim();
  if (!UUID_RE.test(visitId)) {
    return NextResponse.json({ error: 'visit_id is required.' }, { status: 400 });
  }

  const membership = await requireTenantPortalAccess(tenantSlug, `/schedule/${visitId}`, {
    skipFieldEmployeeRouteEnforcement: true,
  });
  const preview = await previewVisitSeriesChange(createAdminClient(), {
    tenantId: membership.tenantId,
    visitId,
    startsLocal: url.searchParams.get('starts_at'),
    endsLocal: url.searchParams.get('ends_at'),
  });
  return NextResponse.json(preview);
}
