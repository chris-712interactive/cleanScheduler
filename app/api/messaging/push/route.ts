import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { platformStaffMfaApiBlock } from '@/lib/auth/enforcePlatformStaffMfa';
import { getAuthContext } from '@/lib/auth/session';
import type { TenantRole } from '@/lib/auth/types';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { publicEnv } from '@/lib/env';
import {
  supportPushOperatorFromContext,
  type SupportPushOperator,
} from '@/lib/messaging/supportPushAccess';
import { readSupportPushConfig } from '@/lib/messaging/supportPushDispatch';
import {
  deleteOwnSupportPushSubscription,
  listSupportPushEndpoints,
  parseSupportPushSubscriptionBody,
  saveSupportPushSubscription,
} from '@/lib/messaging/supportPushStore';
import { getPortalContext, type PortalContext } from '@/lib/portal';
import { inferPortalFromHost } from '@/lib/portal/inferPortalFromHost';
import { resolveActiveTenantPublicDomain } from '@/lib/portal/resolveTenantPublicDomain';
import { createAdminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

/**
 * `/api` is outside the portal rewrite, so `x-portal` is absent and the host
 * is the only signal for tenant vs customer, including a white-label host.
 */
async function resolvePushPortal(): Promise<PortalContext> {
  const portal = await getPortalContext();
  if (portal.kind === 'tenant' || portal.kind === 'customer' || portal.kind === 'admin') {
    return portal;
  }

  const host = (await headers()).get('host');
  const inferred = inferPortalFromHost(host, publicEnv.NEXT_PUBLIC_APP_DOMAIN);
  if (inferred.kind === 'tenant' || inferred.kind === 'customer' || inferred.kind === 'admin') {
    return {
      ...portal,
      kind: inferred.kind,
      tenantSlug: portal.tenantSlug ?? inferred.tenantSlug,
    };
  }

  if (!host) return portal;
  const domain = await resolveActiveTenantPublicDomain(host);
  if (!domain) return portal;
  return {
    kind: 'customer',
    tenantSlug: domain.tenantSlug,
    whiteLabelCustomerPortal: true,
    whiteLabelHostname: domain.hostname,
  };
}

async function resolveOperator(): Promise<
  | { status: 'ok'; operator: SupportPushOperator }
  | { status: 'anonymous' }
  | { status: 'forbidden' }
> {
  const auth = await getAuthContext();
  if (!auth?.user.id) return { status: 'anonymous' };

  const portal = await resolvePushPortal();

  if (portal.kind === 'admin') {
    const mfaBlock = await platformStaffMfaApiBlock(auth.claims.appRole);
    if (mfaBlock) return { status: 'forbidden' };
    const operator = supportPushOperatorFromContext({
      portal: 'admin',
      userId: auth.user.id,
      appRole: auth.claims.appRole,
    });
    return operator ? { status: 'ok', operator } : { status: 'forbidden' };
  }

  if (portal.kind === 'customer') {
    const ctx = await getCustomerPortalContext(auth.user.id);
    if (!ctx) return { status: 'forbidden' };
    let tenantId: string | null = null;
    if (portal.whiteLabelCustomerPortal && portal.tenantSlug) {
      const link = ctx.links.find(
        (item) => item.tenantSlug.toLowerCase() === portal.tenantSlug?.toLowerCase(),
      );
      if (!link) return { status: 'forbidden' };
      tenantId = link.tenantId;
    }
    const operator = supportPushOperatorFromContext({
      portal: 'customer',
      userId: auth.user.id,
      appRole: auth.claims.appRole,
      tenantId,
      hasCustomerIdentity: true,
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
  const auth = await getAuthContext();
  if (!auth?.user.id) return json({ error: 'Sign in again.' }, 401);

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

  const removed = await deleteOwnSupportPushSubscription(
    createAdminClient(),
    auth.user.id,
    endpoint,
  );
  if (!removed.ok && !removed.unavailable) {
    return json({ error: 'Could not turn off this browser.' }, 400);
  }
  return json({ ok: true, unavailable: !removed.ok && removed.unavailable });
}
