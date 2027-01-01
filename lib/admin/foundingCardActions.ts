'use server';

import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import { recordPlatformAuditEvent } from '@/lib/audit/recordPlatformAuditEvent';
import { isMissingFoundingCardSchema } from '@/lib/billing/foundingCardSafeguards';
import { shutdownFoundingCardPayments } from '@/lib/billing/foundingCardShutdown';

export interface FoundingCardFormState {
  error?: string;
}

async function tenantFromForm(formData: FormData) {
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
  if (!tenant || tenant.slug !== tenantSlug) return { error: 'Tenant not found.' as const };
  return { auth, admin, tenant };
}

export async function verifyFoundingCardBusinessAction(
  _prev: FoundingCardFormState,
  formData: FormData,
): Promise<FoundingCardFormState> {
  const loaded = await tenantFromForm(formData);
  if ('error' in loaded) return loaded;
  const items = String(formData.get('verification_items') ?? '').trim();
  const note = String(formData.get('verification_note') ?? '').trim();
  const { data, error } = await loaded.admin.rpc('set_founding_card_verification', {
    p_tenant: loaded.tenant.id,
    p_actor: loaded.auth.user.id,
    p_items: items,
    p_note: note,
  });
  if (error) {
    if (isMissingFoundingCardSchema(error)) {
      return { error: 'Apply migration 0188 before verifying a founding workspace.' };
    }
    return { error: error.message };
  }
  const result = data as { ok?: boolean; error?: string } | null;
  if (!result?.ok) return { error: 'Could not save the verification record.' };
  await recordPlatformAuditEvent(loaded.admin, {
    actorUserId: loaded.auth.user.id,
    action: 'tenant.founding_card_verified',
    targetTenantId: loaded.tenant.id,
    payload: { slug: loaded.tenant.slug },
  });
  redirect(`/tenants/${loaded.tenant.slug}?founding=verified`);
}

export async function setFoundingCardSwitchAction(
  _prev: FoundingCardFormState,
  formData: FormData,
): Promise<FoundingCardFormState> {
  const loaded = await tenantFromForm(formData);
  if ('error' in loaded) return loaded;
  const enabled = String(formData.get('enabled') ?? '') === '1';
  const { data, error } = await loaded.admin.rpc('set_founding_card_switch', {
    p_tenant: loaded.tenant.id,
    p_actor: loaded.auth.user.id,
    p_enabled: enabled,
  });
  if (error) {
    if (isMissingFoundingCardSchema(error)) {
      return { error: 'Apply migration 0188 before changing founding card payments.' };
    }
    return { error: error.message };
  }
  const result = data as { ok?: boolean; error?: string } | null;
  if (!result?.ok) {
    if (result?.error === 'unverified')
      return { error: 'Verify the business before enabling cards.' };
    if (result?.error === 'paused') return { error: 'Restore paused card payments first.' };
    return { error: 'Could not update founding card payments.' };
  }
  if (!enabled) {
    await shutdownFoundingCardPayments(loaded.admin, loaded.tenant.id, { cancelHolds: false });
  }
  redirect(`/tenants/${loaded.tenant.slug}?founding=cards`);
}

export async function restoreFoundingCardPaymentsAction(
  _prev: FoundingCardFormState,
  formData: FormData,
): Promise<FoundingCardFormState> {
  const loaded = await tenantFromForm(formData);
  if ('error' in loaded) return loaded;
  const { data, error } = await loaded.admin.rpc('restore_founding_card_payments', {
    p_tenant: loaded.tenant.id,
    p_actor: loaded.auth.user.id,
  });
  if (error) {
    if (isMissingFoundingCardSchema(error)) {
      return { error: 'Apply migration 0188 before restoring founding card payments.' };
    }
    return { error: error.message };
  }
  const result = data as { ok?: boolean; error?: string } | null;
  if (!result?.ok) {
    if (result?.error === 'month_cap') {
      return { error: 'The free-month cap is used up. Record offline payments instead.' };
    }
    if (result?.error === 'unverified')
      return { error: 'Verify the business before restoring cards.' };
    return { error: 'Could not restore founding card payments.' };
  }
  await recordPlatformAuditEvent(loaded.admin, {
    actorUserId: loaded.auth.user.id,
    action: 'tenant.founding_card_restored',
    targetTenantId: loaded.tenant.id,
    payload: { slug: loaded.tenant.slug },
  });
  redirect(`/tenants/${loaded.tenant.slug}?founding=restored`);
}

export async function pauseFoundingCardPaymentsAction(
  _prev: FoundingCardFormState,
  formData: FormData,
): Promise<FoundingCardFormState> {
  const loaded = await tenantFromForm(formData);
  if ('error' in loaded) return loaded;
  const { error } = await loaded.admin.rpc('pause_founding_card_payments', {
    p_tenant: loaded.tenant.id,
    p_reason: 'admin',
    p_fraud: true,
  });
  if (error) {
    if (isMissingFoundingCardSchema(error)) {
      return { error: 'Apply migration 0188 before pausing founding card payments.' };
    }
    return { error: error.message };
  }
  const shutdown = await shutdownFoundingCardPayments(loaded.admin, loaded.tenant.id, {
    cancelHolds: true,
  });
  if (!shutdown.ok)
    return { error: `Paused, but Stripe shutdown is incomplete: ${shutdown.error}` };
  redirect(`/tenants/${loaded.tenant.slug}?founding=paused`);
}
