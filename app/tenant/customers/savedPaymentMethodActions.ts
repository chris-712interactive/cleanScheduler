'use server';

import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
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
import { getStripe } from '@/lib/stripe/server';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';

async function officeActor(tenantSlug: string, customerId: string): Promise<SavedCardActor> {
  const membership = await requireTenantPortalAccess(tenantSlug, `/customers/${customerId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  return {
    kind: 'office',
    tenantId: membership.tenantId,
    canView:
      hasPermission(permissions, 'billing.view') || hasPermission(permissions, 'billing.manage'),
    canManage: hasPermission(permissions, 'billing.manage'),
  };
}

function stripeDeps() {
  const stripe = getStripe();
  if (!stripe) return null;
  return { stripe, db: savedPaymentMethodDb(createAdminClient()) };
}

function redirectError(customerId: string, message: string): never {
  redirect(`/customers/${customerId}?error=${encodeURIComponent(message)}`);
}

export async function beginOfficeCardSetup(
  tenantSlug: string,
  customerId: string,
): Promise<
  { ok: true; clientSecret: string; stripeAccountId: string } | { ok: false; error: string }
> {
  const actor = await officeActor(tenantSlug, customerId);
  if (actor.kind !== 'office') return { ok: false, error: 'You do not have access to this card.' };
  const access = authorizeSavedCardActor(actor, { tenantId: actor.tenantId, customerId }, 'manage');
  if (!access.ok) return { ok: false, error: access.error };
  const deps = stripeDeps();
  if (!deps) return { ok: false, error: 'Stripe is not configured.' };
  const { guardFoundingCardPayment } = await import('@/lib/billing/foundingCardSafeguards');
  const founding = await guardFoundingCardPayment(createAdminClient(), {
    tenantId: actor.tenantId,
    amountCents: 0,
    officeStarted: true,
    kind: 'setup',
    attemptKey: `office-setup-${actor.tenantId}-${customerId}`,
    audience: 'office',
  });
  if (!founding.ok) return { ok: false, error: founding.message };
  return createCardSetupIntent(deps, actor.tenantId, customerId, founding.reservationKey);
}

export async function completeOfficeCardSetup(
  tenantSlug: string,
  customerId: string,
  setupIntentId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await officeActor(tenantSlug, customerId);
  if (actor.kind !== 'office') return { ok: false, error: 'You do not have access to this card.' };
  const access = authorizeSavedCardActor(actor, { tenantId: actor.tenantId, customerId }, 'manage');
  if (!access.ok) return { ok: false, error: access.error };
  const deps = stripeDeps();
  if (!deps) return { ok: false, error: 'Stripe is not configured.' };
  const saved = await completeCardSetupIntent(deps, {
    tenantId: actor.tenantId,
    customerId,
    setupIntentId,
  });
  if (!saved.ok) return saved;
  return { ok: true };
}

export async function beginOfficeBankSetup(
  tenantSlug: string,
  customerId: string,
): Promise<
  { ok: true; clientSecret: string; stripeAccountId: string } | { ok: false; error: string }
> {
  const actor = await officeActor(tenantSlug, customerId);
  if (actor.kind !== 'office') return { ok: false, error: 'You do not have access to this card.' };
  const access = authorizeSavedCardActor(actor, { tenantId: actor.tenantId, customerId }, 'manage');
  if (!access.ok) return { ok: false, error: access.error };
  const deps = stripeDeps();
  if (!deps) return { ok: false, error: 'Stripe is not configured.' };
  return createBankSetupIntent(deps, actor.tenantId, customerId);
}

export async function setDefaultOfficeCardAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '').trim();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const cardId = String(formData.get('card_id') ?? '').trim();
  const actor = await officeActor(tenantSlug, customerId);
  if (actor.kind !== 'office') redirectError(customerId, 'You do not have access to this card.');
  const access = authorizeSavedCardActor(actor, { tenantId: actor.tenantId, customerId }, 'manage');
  if (!access.ok) redirectError(customerId, access.error);
  const deps = stripeDeps();
  if (!deps) redirectError(customerId, 'Stripe is not configured.');
  const result = await setDefaultSavedCard(deps, { tenantId: actor.tenantId, customerId, cardId });
  if (!result.ok) redirectError(customerId, result.error);
  redirect(`/customers/${customerId}?card=default`);
}

export async function removeOfficeCardAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '').trim();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const cardId = String(formData.get('card_id') ?? '').trim();
  const actor = await officeActor(tenantSlug, customerId);
  if (actor.kind !== 'office') redirectError(customerId, 'You do not have access to this card.');
  const access = authorizeSavedCardActor(actor, { tenantId: actor.tenantId, customerId }, 'manage');
  if (!access.ok) redirectError(customerId, access.error);
  const deps = stripeDeps();
  if (!deps) redirectError(customerId, 'Stripe is not configured.');
  const result = await removeSavedCard(deps, { tenantId: actor.tenantId, customerId, cardId });
  if (!result.ok) redirectError(customerId, result.error);
  redirect(`/customers/${customerId}?card=removed`);
}
