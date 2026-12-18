import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/auth/session';
import type { TenantRole } from '@/lib/auth/types';
import { publicEnv } from '@/lib/env';
import {
  supportPushOperatorFromContext,
  type SupportPushOperator,
} from '@/lib/messaging/supportPushAccess';
import { readSupportPushConfig } from '@/lib/messaging/supportPushDispatch';
import {
  deleteSupportPushSubscription,
  listSupportPushEndpoints,
  parseSupportPushSubscriptionBody,
  saveSupportPushSubscription,
} from '@/lib/messaging/supportPushStore';
import { inferPortalFromHost } from '@/lib/portal/inferPortalFromHost';
import { createAdminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function resolveOperator(): Promise<
  | { status: 'ok'; operator: SupportPushOperator }
  | { status: 'anonymous' }
  | { status: 'forbidden' }
> {
  const auth = await getAuthContext();
  if (!auth?.user.id) return { status: 'anonymous' };

  const host = (await headers()).get('host');
  const portal = inferPortalFromHost(host, publicEnv.NEXT_PUBLIC_APP_DOMAIN);

  if (portal.kind === 'admin') {
    const operator = supportPushOperatorFromContext({
      portal: 'admin',
      userId: auth.user.id,
      appRole: auth.claims.appRole,
    });
    return operator ? { status: 'ok', operator } : { status: 'forbidden' };
  }

  if (portal.kind !== 'tenant' || !portal.tenantSlug) return { status: 'forbidden' };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('tenant_memberships')
    .select('tenant_id, role, tenants!inner ( slug )')
    .eq('user_id', auth.user.id)
    .eq('tenants.slug', portal.tenantSlug)
    .eq('is_active', true)
    .maybeSingle();

  if (error || !data) return { status: 'forbidden' };

  const operator = supportPushOperatorFromContext({
    portal: 'tenant',
    userId: auth.user.id,
    appRole: auth.claims.appRole,
    tenantRole: data.role as TenantRole,
    tenantId: data.tenant_id,
  });
  return operator ? { status: 'ok', operator } : { status: 'forbidden' };
}

export async function GET() {
  const resolved = await resolveOperator();
  if (resolved.status === 'anonymous') return json({ error: 'Sign in again.' }, 401);
  if (resolved.status === 'forbidden')
    return json({ error: 'This account cannot turn on alerts.' }, 403);

  const config = readSupportPushConfig();
  const listed = await listSupportPushEndpoints(createAdminClient(), resolved.operator);
  return json({
    configured: config.configured,
    available: listed.ok,
    unavailable: !listed.ok && listed.unavailable,
    publicKey: config.configured ? config.publicKey : null,
    endpoints: listed.ok ? listed.endpoints : [],
  });
}

export async function POST(request: Request) {
  const resolved = await resolveOperator();
  if (resolved.status === 'anonymous') return json({ error: 'Sign in again.' }, 401);
  if (resolved.status === 'forbidden')
    return json({ error: 'This account cannot turn on alerts.' }, 403);

  const config = readSupportPushConfig();
  if (!config.configured) {
    return json({ error: 'Closed-tab alerts are off in this environment.' }, 200);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Enter a browser subscription.' }, 400);
  }

  const parsed = parseSupportPushSubscriptionBody(body, request.headers.get('user-agent'));
  if (!parsed.ok) return json({ error: parsed.error }, 400);

  const saved = await saveSupportPushSubscription(
    createAdminClient(),
    resolved.operator,
    parsed.subscription,
  );
  if (!saved.ok && saved.unavailable) {
    return json({ error: 'Closed-tab alerts need a database update.', unavailable: true }, 200);
  }
  if (!saved.ok) return json({ error: 'Could not save this browser.' }, 500);
  return json({ ok: true });
}

export async function DELETE(request: Request) {
  const resolved = await resolveOperator();
  if (resolved.status === 'anonymous') return json({ error: 'Sign in again.' }, 401);
  if (resolved.status === 'forbidden')
    return json({ error: 'This account cannot turn on alerts.' }, 403);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Choose a browser subscription to turn off.' }, 400);
  }
  const endpoint =
    body && typeof body === 'object' && 'endpoint' in body && typeof body.endpoint === 'string'
      ? body.endpoint
      : '';

  const removed = await deleteSupportPushSubscription(
    createAdminClient(),
    resolved.operator,
    endpoint,
  );
  if (!removed.ok && !removed.unavailable) {
    return json({ error: 'Could not turn off this browser.' }, 400);
  }
  return json({ ok: true, unavailable: !removed.ok && removed.unavailable });
}
