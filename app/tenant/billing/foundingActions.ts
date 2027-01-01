'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import { publicEnv } from '@/lib/env';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import {
  PLATFORM_BILLING_PORTAL_DENIED,
  canManagePlatformBilling,
} from '@/lib/billing/platformBillingAccess';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import {
  createFoundingCheckoutUrl,
  createFoundingYesCheckoutUrl,
} from '@/lib/billing/foundingCheckout';
import {
  FOUNDING_REGULAR_CENTS,
  foundingRegularPriceMonthlyLabel,
  loadFoundingOffer,
  parseFoundingPlan,
} from '@/lib/billing/foundingOffer';

function resolveRequestOrigin(h: Headers): URL {
  const forwardedProto = h.get('x-forwarded-proto');
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const protocol = forwardedProto ?? 'https';
  if (!host) {
    return new URL(`https://${publicEnv.NEXT_PUBLIC_APP_DOMAIN}`);
  }
  return new URL(`${protocol}://${host}`);
}

function buildTenantOrigin(slug: string, requestOrigin: URL): string {
  const appDomain = publicEnv.NEXT_PUBLIC_APP_DOMAIN;
  return `${requestOrigin.protocol}//${slug}.${appDomain}`;
}

async function billingManagerContext(slug: string) {
  const membership = await requireTenantPortalAccess(slug, '/billing', {
    allowBillingResume: true,
    internalPathname: '/tenant/billing',
    browserPathname: '/billing',
  });
  const requestHeaders = await headers();
  const tenantOrigin = buildTenantOrigin(
    membership.tenantSlug,
    resolveRequestOrigin(requestHeaders),
  );
  const billingPath = `${tenantOrigin.replace(/\/$/, '')}/billing`;
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canManagePlatformBilling({ role: membership.role, permissions })) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent(PLATFORM_BILLING_PORTAL_DENIED)}`,
    );
  }
  const auth = await getAuthContext();
  const email = auth?.user.email?.trim().toLowerCase();
  if (!email || !auth) {
    redirect(`/sign-in?next=${encodeURIComponent(`${tenantOrigin}/billing`)}`);
  }
  return { membership, billingPath, admin, email, userId: auth.user.id };
}

export async function startFoundingCheckout(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const ctx = await billingManagerContext(slug);
  const supabase = createTenantPortalDbClient();
  const { data: billing } = await supabase
    .from('tenant_billing_accounts')
    .select('stripe_customer_id')
    .eq('tenant_id', ctx.membership.tenantId)
    .maybeSingle();

  const result = await createFoundingCheckoutUrl(ctx.admin, {
    tenantId: ctx.membership.tenantId,
    tenantSlug: ctx.membership.tenantSlug,
    customerEmail: ctx.email,
    stripeCustomerId: billing?.stripe_customer_id,
    plan: String(formData.get('founding_plan') ?? ''),
    choice: String(formData.get('founding_choice') ?? ''),
    successUrl: ctx.billingPath,
    cancelUrl: ctx.billingPath,
  });
  if (!result.ok) {
    redirect(`${ctx.billingPath}?resume=error&message=${encodeURIComponent(result.error)}`);
  }
  redirect(result.url);
}

export async function startFoundingYesCheckout(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const ctx = await billingManagerContext(slug);
  const loaded = await loadFoundingOffer(ctx.admin, ctx.membership.tenantId);
  const plan = parseFoundingPlan(loaded.offer?.plan);
  if (!plan) {
    redirect(
      `${ctx.billingPath}?resume=error&message=${encodeURIComponent('The founding plan is missing.')}`,
    );
  }
  const supabase = createTenantPortalDbClient();
  const { data: billing } = await supabase
    .from('tenant_billing_accounts')
    .select('stripe_customer_id')
    .eq('tenant_id', ctx.membership.tenantId)
    .maybeSingle();

  const result = await createFoundingYesCheckoutUrl(ctx.admin, {
    tenantId: ctx.membership.tenantId,
    tenantSlug: ctx.membership.tenantSlug,
    customerEmail: ctx.email,
    stripeCustomerId: billing?.stripe_customer_id,
    actorUserId: ctx.userId,
    shownPrice: foundingRegularPriceMonthlyLabel(plan),
    priceCents: FOUNDING_REGULAR_CENTS[plan],
    successUrl: ctx.billingPath,
    cancelUrl: ctx.billingPath,
  });
  if (!result.ok) {
    redirect(`${ctx.billingPath}?resume=error&message=${encodeURIComponent(result.error)}`);
  }
  redirect(result.url);
}
