'use server';

import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { denyUnlessMembershipPermission } from '@/lib/tenant/assertMembershipPermission';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';
import { assertConnectChargeAllowed } from '@/lib/billing/connectChargeGuard';
import { getStripe } from '@/lib/stripe/server';
import { isOutboundSuppressed, OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import {
  parseConnectApplicationFeeBps,
  subscriptionApplicationFeePercent,
} from '@/lib/billing/connectApplicationFee';
import { computeBillingCycleAnchorUnix } from '@/lib/billing/billingCycleAnchor';

const SUBSCRIPTION_CHECKOUT_KIND = 'tenant_customer_subscription' as const;

export async function createCustomerSubscriptionCheckoutSessionAction(
  formData: FormData,
): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '').trim();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const servicePlanId = String(formData.get('service_plan_id') ?? '').trim();
  const membership = await requireTenantPortalAccess(tenantSlug, `/customers/${customerId}`);
  const denied = await denyUnlessMembershipPermission(membership, 'billing.manage');
  if (denied) {
    redirect(`/customers/${customerId}?error=${encodeURIComponent(denied)}`);
  }
  const admin = createAdminClient();

  const gate = await requireConnectForOnlinePayments(admin, membership.tenantId);
  if (!gate.ok) {
    redirect(`/customers/${customerId}?error=${encodeURIComponent(gate.message)}`);
  }

  const velocity = await assertConnectChargeAllowed(admin, {
    tenantId: membership.tenantId,
    customerId,
    actorUserId: null,
    kind: 'subscription_checkout',
    amountCents: 0,
    officeStarted: true,
    attemptKey: `subscription-${customerId}-${servicePlanId}`,
    audience: 'office',
    foundingKind: 'subscription_checkout',
  });
  if (!velocity.ok) {
    redirect(`/customers/${customerId}?error=${encodeURIComponent(velocity.message)}`);
  }

  const [
    { data: plan, error: planErr },
    { data: cust, error: custErr },
    { data: conn, error: connErr },
    { data: link },
  ] = await Promise.all([
    admin
      .from('service_plans')
      .select('id, name, amount_cents, currency, billing_interval')
      .eq('id', servicePlanId)
      .eq('tenant_id', membership.tenantId)
      .eq('is_active', true)
      .maybeSingle(),
    admin
      .from('customers')
      .select(
        `
        id,
        customer_identities ( email )
      `,
      )
      .eq('id', customerId)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle(),
    admin
      .from('tenant_stripe_connect_accounts')
      .select('stripe_account_id')
      .eq('tenant_id', membership.tenantId)
      .maybeSingle(),
    admin
      .from('tenant_customer_stripe_customers')
      .select('stripe_customer_id')
      .eq('tenant_id', membership.tenantId)
      .eq('customer_id', customerId)
      .maybeSingle(),
  ]);

  if (planErr || !plan) {
    redirect(
      `/customers/${customerId}?error=${encodeURIComponent('Service plan not found or inactive.')}`,
    );
  }
  if (custErr || !cust) {
    redirect(`/customers/${customerId}?error=${encodeURIComponent('Customer not found.')}`);
  }
  if (connErr || !conn?.stripe_account_id) {
    redirect(
      `/customers/${customerId}?error=${encodeURIComponent('Stripe Connect is not linked.')}`,
    );
  }

  const identity = cust.customer_identities as { email: string | null } | null;
  const email = identity?.email?.trim() ?? '';
  if (!link?.stripe_customer_id && !email) {
    redirect(
      `/customers/${customerId}?error=${encodeURIComponent('Add an email on the customer before starting checkout.')}`,
    );
  }

  if (isOutboundSuppressed()) {
    redirect(`/customers/${customerId}?error=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`);
  }

  const stripe = getStripe();
  if (!stripe) {
    redirect(`/customers/${customerId}?error=${encodeURIComponent('Stripe is not configured.')}`);
  }

  const origin = getPublicOrigin(membership.tenantSlug);
  const feeBps = parseConnectApplicationFeeBps();
  const applicationFeePercent = subscriptionApplicationFeePercent(feeBps);

  const anchorDayRaw = String(formData.get('billing_anchor_day') ?? '').trim();
  let billingCycleAnchor: number | undefined;
  if (plan.billing_interval === 'month' && anchorDayRaw) {
    const d = Number.parseInt(anchorDayRaw, 10);
    if (Number.isFinite(d) && d >= 1 && d <= 28) {
      billingCycleAnchor = computeBillingCycleAnchorUnix(d);
    }
  }

  const { data: properties } = await admin
    .from('tenant_customer_properties')
    .select('id')
    .eq('tenant_id', membership.tenantId)
    .eq('customer_id', customerId);
  const propertyIds = (properties ?? []).map((row) => row.id);
  const requestedPropertyId = String(formData.get('property_id') ?? '').trim();
  const propertyId =
    propertyIds.length === 1
      ? propertyIds[0]
      : propertyIds.find((id) => id === requestedPropertyId);
  if (propertyIds.length > 1 && !propertyId) {
    redirect(
      `/customers/${customerId}?error=${encodeURIComponent('Choose which property this subscription covers.')}`,
    );
  }
  if (propertyId) {
    const { data: existingSub } = await admin
      .from('customer_subscriptions')
      .select('id')
      .eq('tenant_id', membership.tenantId)
      .eq('property_id', propertyId)
      .in('status', ['incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused'])
      .maybeSingle();
    if (existingSub) {
      redirect(
        `/customers/${customerId}?error=${encodeURIComponent('This property already has an open subscription.')}`,
      );
    }
  }

  const meta = {
    kind: SUBSCRIPTION_CHECKOUT_KIND,
    tenant_id: membership.tenantId,
    customer_id: customerId,
    service_plan_id: servicePlanId,
    ...(propertyId ? { property_id: propertyId } : {}),
    ...(velocity.reservationKey ? { founding_card_attempt_key: velocity.reservationKey } : {}),
  };

  const session = await stripe.checkout.sessions.create(
    {
      mode: 'subscription',
      ...(link?.stripe_customer_id
        ? { customer: link.stripe_customer_id }
        : { customer_email: email }),
      line_items: [
        {
          price_data: {
            currency: (plan.currency ?? 'usd').toLowerCase(),
            unit_amount: plan.amount_cents,
            product_data: {
              name: plan.name.trim() || 'Subscription',
            },
            recurring: {
              interval: plan.billing_interval,
            },
          },
          quantity: 1,
        },
      ],
      success_url: `${origin}/customers/${customerId}?subscription_checkout=success`,
      cancel_url: `${origin}/customers/${customerId}?subscription_checkout=canceled`,
      metadata: meta,
      subscription_data: {
        metadata: meta,
        ...(billingCycleAnchor ? { billing_cycle_anchor: billingCycleAnchor } : {}),
        ...(applicationFeePercent != null
          ? { application_fee_percent: applicationFeePercent }
          : {}),
      },
    },
    { stripeAccount: conn.stripe_account_id },
  );

  if (!session.url) {
    redirect(`/customers/${customerId}?error=${encodeURIComponent('Could not start checkout.')}`);
  }

  redirect(session.url);
}
