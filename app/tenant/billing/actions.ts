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
import { enableAutomaticTaxOnPlatformSubscription } from '@/lib/billing/platformAutomaticTax';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { createPlatformSubscriptionCheckoutUrl } from '@/lib/billing/platformCheckout';
import { parsePlatformPlanTier } from '@/lib/billing/platformPlanTier';
import { parsePlatformBillingInterval, resolvePlatformPriceId } from '@/lib/billing/platformPlans';
import { loadLaunchPromotionCodeId } from '@/lib/programs/loadLaunchProgram';
import { getStripe } from '@/lib/stripe/server';
import { isOutboundSuppressed, OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';
import type { Tables } from '@/lib/supabase/database.types';

type TenantBillingRow = Tables<'tenant_billing_accounts'>;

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

export async function resumePlatformSubscriptionCheckout(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const requestHeaders = await headers();
  const membership = await requireTenantPortalAccess(slug, '/billing', {
    allowBillingResume: true,
    internalPathname: '/tenant/billing',
    browserPathname: '/billing',
  });

  const requestOrigin = resolveRequestOrigin(requestHeaders);
  const tenantOrigin = buildTenantOrigin(membership.tenantSlug, requestOrigin);
  const billingPath = `${tenantOrigin.replace(/\/$/, '')}/billing`;
  const resumeAdmin = createAdminClient();
  const resumePermissions = await resolveMembershipPermissions(resumeAdmin, membership);
  if (!canManagePlatformBilling({ role: membership.role, permissions: resumePermissions })) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent(PLATFORM_BILLING_PORTAL_DENIED)}`,
    );
  }

  const auth = await getAuthContext();
  const email = auth?.user.email?.trim().toLowerCase();
  if (!email) {
    redirect(`/sign-in?next=${encodeURIComponent(`${tenantOrigin}/billing`)}`);
  }

  const tier = parsePlatformPlanTier(String(formData.get('platform_plan') ?? ''));
  const billingInterval = parsePlatformBillingInterval(
    String(formData.get('billing_interval') ?? ''),
  );
  if (!tier) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Choose Starter, Business, or Pro to continue.')}`,
    );
  }
  if (!billingInterval) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Choose monthly or yearly billing.')}`,
    );
  }

  const supabase = createTenantPortalDbClient();
  const billingRes = await supabase
    .from('tenant_billing_accounts')
    .select('*')
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  const billing = billingRes.data as unknown as TenantBillingRow | null;
  const error = billingRes.error;

  if (error || !billing) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Billing is not set up for this workspace.')}`,
    );
  }

  if (isOutboundSuppressed()) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`,
    );
  }

  const stripe = getStripe();
  const priceId = resolvePlatformPriceId(tier, { interval: billingInterval });
  if (!stripe || !priceId) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Stripe checkout is not configured for the selected plan.')}`,
    );
  }

  const checkoutAdmin = createAdminClient();
  const { loadFoundingOffer, foundingHidesStandardPicker } =
    await import('@/lib/billing/foundingOffer');
  const founding = await loadFoundingOffer(checkoutAdmin, membership.tenantId);
  if (foundingHidesStandardPicker(founding.offer)) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('This workspace uses the founding offer. Choose a founding option on this page.')}`,
    );
  }

  const promotionCodeId =
    tier === 'starter' ? await loadLaunchPromotionCodeId(supabase, membership.tenantId) : null;

  const checkoutUrl = await createPlatformSubscriptionCheckoutUrl({
    tenantId: membership.tenantId,
    tenantSlug: membership.tenantSlug,
    customerEmail: email,
    platformPlan: tier,
    billingInterval,
    successUrl: billingPath,
    cancelUrl: billingPath,
    stripeCustomerId: billing.stripe_customer_id,
    promotionCodeId,
  });

  if (!checkoutUrl) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Could not start checkout.')}`,
    );
  }

  redirect(checkoutUrl);
}

export async function openPlatformBillingPortal(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const requestHeaders = await headers();
  const membership = await requireTenantPortalAccess(slug, '/billing', {
    allowBillingResume: true,
    internalPathname: '/tenant/billing',
    browserPathname: '/billing',
  });

  const requestOrigin = resolveRequestOrigin(requestHeaders);
  const tenantOrigin = buildTenantOrigin(membership.tenantSlug, requestOrigin);
  const billingPath = `${tenantOrigin.replace(/\/$/, '')}/billing`;

  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canManagePlatformBilling({ role: membership.role, permissions })) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent(PLATFORM_BILLING_PORTAL_DENIED)}`,
    );
  }

  const supabase = createTenantPortalDbClient();
  const billingRes = await supabase
    .from('tenant_billing_accounts')
    .select('stripe_customer_id, stripe_subscription_id')
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  const billing = billingRes.data as unknown as Pick<
    TenantBillingRow,
    'stripe_customer_id' | 'stripe_subscription_id'
  > | null;

  if (isOutboundSuppressed()) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`,
    );
  }

  const customerId = billing?.stripe_customer_id?.trim();
  if (billingRes.error || !customerId) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Billing portal is not available for this workspace yet.')}`,
    );
  }

  const stripe = getStripe();
  if (!stripe) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Stripe is not configured.')}`,
    );
  }

  const subscriptionId = billing?.stripe_subscription_id?.trim();
  if (subscriptionId) {
    try {
      await enableAutomaticTaxOnPlatformSubscription(stripe, subscriptionId, customerId);
    } catch {
      // A rejected tax update must not block the portal. The Tax migration tool covers the rest.
    }
  }

  const { loadFoundingOffer, foundingBlocksPlanChange } =
    await import('@/lib/billing/foundingOffer');
  const founding = await loadFoundingOffer(admin, membership.tenantId);
  const foundingPortalId = process.env.STRIPE_FOUNDING_BILLING_PORTAL_CONFIGURATION_ID?.trim();
  if (foundingBlocksPlanChange(founding.offer) && !foundingPortalId) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Plan changes are closed during the founding offer. Contact support to update a card.')}`,
    );
  }

  let portalUrl: string | null = null;
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: billingPath,
      ...(foundingBlocksPlanChange(founding.offer) && foundingPortalId
        ? { configuration: foundingPortalId }
        : {}),
    });
    portalUrl = session.url;
  } catch {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Could not open billing portal.')}`,
    );
  }

  if (!portalUrl) {
    redirect(
      `${billingPath}?resume=error&message=${encodeURIComponent('Could not open billing portal.')}`,
    );
  }

  redirect(portalUrl);
}
