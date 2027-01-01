'use server';

import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';
import { customerPaymentMethodsGateMessage } from '@/lib/billing/customerOnlinePaymentsCopy';
import { getStripe } from '@/lib/stripe/server';
import { isOutboundSuppressed, OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';
import { customerPortalUrlFromRequest } from '@/lib/portal/customerPortalOrigin';
import { createConnectCustomerBillingPortalSession } from '@/lib/billing/connectCustomerBillingPortal';
import {
  authorizeSavedCardActor,
  type SavedCardActor,
} from '@/lib/billing/savedPaymentMethodAccess';
import {
  completeCardSetupIntent,
  createBankSetupIntent,
  createCardSetupIntent,
  removeSavedCard,
  savedPaymentMethodDb,
  setDefaultSavedCard,
} from '@/lib/billing/savedPaymentMethods';

function redirectError(message: string): never {
  redirect(`/payment-methods?error=${encodeURIComponent(message)}`);
}

async function customerActor(): Promise<SavedCardActor> {
  const auth = await requirePortalAccess('customer', '/payment-methods');
  const ctx = await getCustomerPortalContext(auth.user.id);
  return {
    kind: 'customer',
    links: (ctx?.links ?? []).map((link) => ({
      tenantId: link.tenantId,
      customerId: link.customerId,
    })),
  };
}

function stripeDeps() {
  const stripe = getStripe();
  if (!stripe) return null;
  return { stripe, db: savedPaymentMethodDb(createAdminClient()) };
}

export async function beginCustomerCardSetup(
  tenantId: string,
  customerId: string,
): Promise<
  { ok: true; clientSecret: string; stripeAccountId: string } | { ok: false; error: string }
> {
  const access = authorizeSavedCardActor(await customerActor(), { tenantId, customerId }, 'manage');
  if (!access.ok) return { ok: false, error: access.error };
  const deps = stripeDeps();
  if (!deps) return { ok: false, error: 'Stripe is not configured.' };
  const { guardFoundingCardPayment } = await import('@/lib/billing/foundingCardSafeguards');
  const founding = await guardFoundingCardPayment(createAdminClient(), {
    tenantId,
    amountCents: 0,
    officeStarted: false,
    kind: 'setup',
    attemptKey: `customer-setup-${tenantId}-${customerId}`,
    audience: 'customer',
  });
  if (!founding.ok)
    return { ok: false, error: customerPaymentMethodsGateMessage(founding.message) };
  const created = await createCardSetupIntent(deps, tenantId, customerId, founding.reservationKey);
  if (!created.ok) return { ok: false, error: customerPaymentMethodsGateMessage(created.error) };
  return created;
}

export async function completeCustomerCardSetup(
  tenantId: string,
  customerId: string,
  setupIntentId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const access = authorizeSavedCardActor(await customerActor(), { tenantId, customerId }, 'manage');
  if (!access.ok) return { ok: false, error: access.error };
  const deps = stripeDeps();
  if (!deps) return { ok: false, error: 'Stripe is not configured.' };
  const saved = await completeCardSetupIntent(deps, { tenantId, customerId, setupIntentId });
  if (!saved.ok) return saved;
  return { ok: true };
}

export async function beginCustomerBankSetup(
  tenantId: string,
  customerId: string,
): Promise<
  { ok: true; clientSecret: string; stripeAccountId: string } | { ok: false; error: string }
> {
  const access = authorizeSavedCardActor(await customerActor(), { tenantId, customerId }, 'manage');
  if (!access.ok) return { ok: false, error: access.error };
  const deps = stripeDeps();
  if (!deps) return { ok: false, error: 'Stripe is not configured.' };
  const created = await createBankSetupIntent(deps, tenantId, customerId);
  if (!created.ok) return { ok: false, error: customerPaymentMethodsGateMessage(created.error) };
  return created;
}

export async function completeCustomerSavedSetupReturn(
  setupIntentId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await customerActor();
  const deps = stripeDeps();
  if (!deps) return { ok: false, error: 'Stripe is not configured.' };
  if (actor.kind !== 'customer')
    return { ok: false, error: 'You do not have access to this card.' };
  let lastError = 'Payment method setup could not be confirmed.';
  for (const link of actor.links) {
    const saved = await completeCardSetupIntent(deps, {
      tenantId: link.tenantId,
      customerId: link.customerId,
      setupIntentId,
    });
    if (saved.ok) return { ok: true };
    lastError = saved.error;
  }
  return { ok: false, error: lastError };
}

export async function setDefaultCustomerCardAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const cardId = String(formData.get('card_id') ?? '').trim();
  const access = authorizeSavedCardActor(await customerActor(), { tenantId, customerId }, 'manage');
  if (!access.ok) redirectError(access.error);
  const deps = stripeDeps();
  if (!deps) redirectError('Stripe is not configured.');
  const result = await setDefaultSavedCard(deps, { tenantId, customerId, cardId });
  if (!result.ok) redirectError(result.error);
  redirect('/payment-methods?card=default');
}

export async function removeCustomerCardAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const cardId = String(formData.get('card_id') ?? '').trim();
  const access = authorizeSavedCardActor(await customerActor(), { tenantId, customerId }, 'manage');
  if (!access.ok) redirectError(access.error);
  const deps = stripeDeps();
  if (!deps) redirectError('Stripe is not configured.');
  const result = await removeSavedCard(deps, { tenantId, customerId, cardId });
  if (!result.ok) redirectError(result.error);
  redirect('/payment-methods?card=removed');
}

export async function openCustomerPaymentMethodsPortalAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const access = authorizeSavedCardActor(await customerActor(), { tenantId, customerId }, 'manage');
  if (!access.ok) redirect('/access-denied?reason=forbidden');

  const admin = createAdminClient();
  const gate = await requireConnectForOnlinePayments(admin, tenantId);
  if (!gate.ok) redirectError(customerPaymentMethodsGateMessage(gate.message));

  const [{ data: link }, { data: conn }] = await Promise.all([
    admin
      .from('tenant_customer_stripe_customers')
      .select('stripe_customer_id')
      .eq('tenant_id', tenantId)
      .eq('customer_id', customerId)
      .maybeSingle(),
    admin
      .from('tenant_stripe_connect_accounts')
      .select('stripe_account_id')
      .eq('tenant_id', tenantId)
      .maybeSingle(),
  ]);

  if (!link?.stripe_customer_id || !conn?.stripe_account_id) {
    redirectError(
      'Saved payment methods are not available for this provider yet. Pay an invoice or start a subscription first.',
    );
  }

  if (isOutboundSuppressed()) redirectError(OUTBOUND_SUPPRESSED_MESSAGE);

  const stripe = getStripe();
  if (!stripe) redirectError('Stripe is not configured.');

  const returnUrl = await customerPortalUrlFromRequest('/payment-methods');
  const url = await createConnectCustomerBillingPortalSession({
    stripe,
    stripeAccountId: conn.stripe_account_id,
    stripeCustomerId: link.stripe_customer_id,
    returnUrl,
  });
  if (!url) redirectError('Could not open billing portal.');
  redirect(url);
}
