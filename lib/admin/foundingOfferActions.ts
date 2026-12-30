'use server';

import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import { recordPlatformAuditEvent } from '@/lib/audit/recordPlatformAuditEvent';
import { extendTenantTrial } from '@/lib/billing/extendTenantTrial';
import {
  foundingDaysToReachThirtyFromSignup,
  isMissingFoundingSchema,
  loadFoundingOffer,
} from '@/lib/billing/foundingOffer';

export interface FoundingOfferFormState {
  error?: string;
}

function rpcErrorMessage(code: string | undefined): string {
  if (code === 'cap') return 'Five founding workspaces are already marked.';
  if (code === 'launch_award') {
    return 'This workspace already has a New Business Launch Program award.';
  }
  if (code === 'already_paid') {
    return 'This workspace already paid for a founding choice. The mark stays.';
  }
  if (code === 'checkout_pending') {
    return 'A founding checkout is still open. Expire it before unmarking.';
  }
  if (code === 'tenant_missing') return 'Tenant not found.';
  return 'Could not update the founding offer.';
}

export async function markFoundingOfferAction(
  _prev: FoundingOfferFormState,
  formData: FormData,
): Promise<FoundingOfferFormState> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const auth = await requirePlatformAdmin(`/tenants/${tenantSlug}`);
  const admin = createAdminClient();
  const { data: tenant } = await admin
    .from('tenants')
    .select('id, slug, created_at')
    .eq('id', tenantId)
    .maybeSingle();
  if (!tenant || tenant.slug !== tenantSlug) return { error: 'Tenant not found.' };

  const { data, error } = await admin.rpc('mark_founding_offer', {
    p_tenant: tenant.id,
    p_actor: auth.user.id,
  });
  if (error) {
    if (isMissingFoundingSchema(error)) {
      return { error: 'Apply migration 0187 before marking a founding workspace.' };
    }
    return { error: error.message };
  }
  const result = data as { ok?: boolean; error?: string } | null;
  if (!result?.ok) return { error: rpcErrorMessage(result?.error) };

  const thirty = await applyFoundingThirtyDayTrial(admin, {
    tenantId: tenant.id,
    signupAt: tenant.created_at,
    actorUserId: auth.user.id,
  });
  if (!thirty.ok) return { error: thirty.error };

  await recordPlatformAuditEvent(admin, {
    actorUserId: auth.user.id,
    action: 'tenant.founding_marked',
    targetTenantId: tenant.id,
    payload: { slug: tenant.slug },
  });

  redirect(`/tenants/${tenant.slug}?founding=marked`);
}

export async function unmarkFoundingOfferAction(
  _prev: FoundingOfferFormState,
  formData: FormData,
): Promise<FoundingOfferFormState> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const auth = await requirePlatformAdmin(`/tenants/${tenantSlug}`);
  const admin = createAdminClient();
  const { data: tenant } = await admin
    .from('tenants')
    .select('id, slug')
    .eq('id', tenantId)
    .maybeSingle();
  if (!tenant || tenant.slug !== tenantSlug) return { error: 'Tenant not found.' };

  const { expireFoundingCheckoutSessions } = await import('@/lib/billing/foundingCheckout');
  const expired = await expireFoundingCheckoutSessions(admin, tenant.id);
  if (!expired.ok) return { error: expired.error };
  const { data, error } = await admin.rpc('unmark_founding_offer', { p_tenant: tenant.id });
  if (error) {
    if (isMissingFoundingSchema(error)) {
      return { error: 'Apply migration 0187 before changing a founding mark.' };
    }
    return { error: error.message };
  }
  const result = data as { ok?: boolean; error?: string } | null;
  if (!result?.ok) return { error: rpcErrorMessage(result?.error) };

  await recordPlatformAuditEvent(admin, {
    actorUserId: auth.user.id,
    action: 'tenant.founding_unmarked',
    targetTenantId: tenant.id,
    payload: { slug: tenant.slug },
  });
  redirect(`/tenants/${tenant.slug}?founding=unmarked`);
}

async function applyFoundingThirtyDayTrial(
  admin: ReturnType<typeof createAdminClient>,
  input: { tenantId: string; signupAt: string | null; actorUserId: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const loaded = await loadFoundingOffer(admin, input.tenantId);
  if (loaded.schemaMissing) {
    return { ok: false, error: 'Apply migration 0187 before setting the founding free month.' };
  }
  if (!loaded.offer) return { ok: false, error: 'Mark this workspace as founding first.' };

  const { data: billing } = await admin
    .from('tenant_billing_accounts')
    .select('trial_ends_at, trial_started_at')
    .eq('tenant_id', input.tenantId)
    .maybeSingle();

  const days = foundingDaysToReachThirtyFromSignup({
    signupAt: billing?.trial_started_at ?? input.signupAt,
    trialEndsAt: billing?.trial_ends_at ?? null,
    now: new Date(),
  });
  if (days == null) {
    return { ok: false, error: 'Could not work out the days needed to reach 30 days from signup.' };
  }
  if (days === 0) {
    await admin
      .from('founding_offers')
      .update({
        free_ends_at: billing?.trial_ends_at ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('tenant_id', input.tenantId);
    return { ok: true };
  }

  const extended = await extendTenantTrial(admin, {
    tenantId: input.tenantId,
    actorUserId: input.actorUserId,
    extraDays: days,
  });
  if (!extended.ok) return { ok: false, error: extended.error };
  await admin
    .from('founding_offers')
    .update({
      free_ends_at: extended.trialEndsAt,
      updated_at: new Date().toISOString(),
    })
    .eq('tenant_id', input.tenantId);
  return { ok: true };
}

export async function setFoundingThirtyDayTrialAction(
  _prev: FoundingOfferFormState,
  formData: FormData,
): Promise<FoundingOfferFormState> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const auth = await requirePlatformAdmin(`/tenants/${tenantSlug}`);
  const admin = createAdminClient();
  const { data: tenant } = await admin
    .from('tenants')
    .select('id, slug, created_at')
    .eq('id', tenantId)
    .maybeSingle();
  if (!tenant || tenant.slug !== tenantSlug) return { error: 'Tenant not found.' };

  const thirty = await applyFoundingThirtyDayTrial(admin, {
    tenantId: tenant.id,
    signupAt: tenant.created_at,
    actorUserId: auth.user.id,
  });
  if (!thirty.ok) return { error: thirty.error };
  redirect(`/tenants/${tenant.slug}?founding=trial`);
}
