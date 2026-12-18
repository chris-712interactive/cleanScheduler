'use server';

import { redirect } from 'next/navigation';
import {
  enforceTenantConnectAccount,
  reviewFraudSignal,
  runTenantFraudPlaybook,
  setTenantFraudHighRisk,
} from '@/lib/admin/fraudPhase2';
import { FRAUD_PHASE2_SCHEMA_MESSAGE, isFraudPhase2SchemaMissing } from '@/lib/admin/fraudSchema';
import { normalizePlaybookReason, type FraudPlaybookStripeAction } from '@/lib/admin/fraudPlaybook';
import type { FraudSignalDecision } from '@/lib/admin/fraudSignals';
import { requireAuth } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/server';

export interface FraudPhase2FormState {
  error?: string;
  ok?: string;
}

async function requirePlatformAdmin(nextPath: string) {
  const auth = await requireAuth(nextPath);
  const role = auth.claims.appRole;
  if (role !== 'super_admin' && role !== 'admin') {
    redirect('/access-denied?reason=forbidden');
  }
  return auth;
}

async function resolveTenant(tenantId: string, tenantSlug: string) {
  const admin = createAdminClient();
  const { data: tenant, error } = await admin
    .from('tenants')
    .select('id, slug')
    .eq('id', tenantId)
    .maybeSingle();
  if (error || !tenant || tenant.slug !== tenantSlug) return null;
  return tenant;
}

function readStripeAction(value: string): FraudPlaybookStripeAction | null {
  if (value === 'none' || value === 'restrict' || value === 'reject') return value;
  return null;
}

export async function setTenantHighRiskAction(
  _prev: FraudPhase2FormState,
  formData: FormData,
): Promise<FraudPhase2FormState> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const reason = String(formData.get('reason') ?? '').trim();
  const auth = await requirePlatformAdmin(`/tenants/${tenantSlug}`);
  const tenant = await resolveTenant(tenantId, tenantSlug);
  if (!tenant) return { error: 'Tenant not found.' };
  if (reason.length < 3) return { error: 'Enter a reason at least 3 characters long.' };

  const admin = createAdminClient();
  const result = await setTenantFraudHighRisk(admin, {
    tenantId: tenant.id,
    actorUserId: auth.user.id,
    highRisk: true,
    reason,
  });
  if (!result.ok) return { error: result.error };
  redirect(`/tenants/${tenant.slug}?risk=high_risk`);
}

export async function clearTenantHighRiskAction(
  _prev: FraudPhase2FormState,
  formData: FormData,
): Promise<FraudPhase2FormState> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const auth = await requirePlatformAdmin(`/tenants/${tenantSlug}`);
  const tenant = await resolveTenant(tenantId, tenantSlug);
  if (!tenant) return { error: 'Tenant not found.' };

  const admin = createAdminClient();
  const result = await setTenantFraudHighRisk(admin, {
    tenantId: tenant.id,
    actorUserId: auth.user.id,
    highRisk: false,
  });
  if (!result.ok) return { error: result.error };
  redirect(`/tenants/${tenant.slug}?risk=high_risk_cleared`);
}

export async function reviewFraudSignalAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const signalId = String(formData.get('signal_id') ?? '').trim();
  const decisionRaw = String(formData.get('decision') ?? '').trim();
  const note = String(formData.get('note') ?? '').trim();
  const returnPath = tenantSlug ? `/tenants/${tenantSlug}` : '/fraud';
  const auth = await requirePlatformAdmin(returnPath);
  if (decisionRaw !== 'confirm' && decisionRaw !== 'dismiss') {
    redirect('/fraud?review=failed');
  }
  const decision = decisionRaw as FraudSignalDecision;
  const tenant = await resolveTenant(tenantId, tenantSlug);
  if (!tenant) redirect('/fraud?review=failed');

  const admin = createAdminClient();
  const result = await reviewFraudSignal(admin, {
    signalId,
    tenantId: tenant.id,
    actorUserId: auth.user.id,
    decision,
    note,
  });
  if (!result.ok) redirect('/fraud?review=failed');
  redirect(decision === 'confirm' ? '/fraud?review=confirmed' : '/fraud?review=dismissed');
}

export async function runFraudPlaybookAction(
  _prev: FraudPhase2FormState,
  formData: FormData,
): Promise<FraudPhase2FormState> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const reason = normalizePlaybookReason(String(formData.get('reason') ?? ''));
  const stripeAction = readStripeAction(String(formData.get('stripe_action') ?? 'none'));
  const blockOwnerEmail = String(formData.get('block_owner_email') ?? '') === 'yes';
  const confirmed = String(formData.get('confirm') ?? '') === 'yes';
  const auth = await requirePlatformAdmin(`/tenants/${tenantSlug}`);
  const tenant = await resolveTenant(tenantId, tenantSlug);
  if (!tenant) return { error: 'Tenant not found.' };
  if (!reason) return { error: 'Enter a reason at least 3 characters long.' };
  if (!stripeAction) return { error: 'Choose a Stripe action.' };
  if (!confirmed) return { error: 'Confirm the incident playbook before running it.' };

  const admin = createAdminClient();
  const { data: flags, error: flagError } = await admin
    .from('tenants')
    .select('connect_enforcement_status')
    .eq('id', tenant.id)
    .maybeSingle();
  if (flagError) {
    if (isFraudPhase2SchemaMissing(flagError)) return { error: FRAUD_PHASE2_SCHEMA_MESSAGE };
    return { error: 'Could not read enforcement status.' };
  }
  const connectEnforcementStatus =
    flags?.connect_enforcement_status === 'restricted' ||
    flags?.connect_enforcement_status === 'rejected'
      ? flags.connect_enforcement_status
      : 'none';

  const [{ data: onboarding }, { data: connect }] = await Promise.all([
    admin
      .from('tenant_onboarding_profiles')
      .select('owner_email')
      .eq('tenant_id', tenant.id)
      .maybeSingle(),
    admin
      .from('tenant_stripe_connect_accounts')
      .select('stripe_account_id')
      .eq('tenant_id', tenant.id)
      .maybeSingle(),
  ]);

  const result = await runTenantFraudPlaybook(admin, {
    tenantId: tenant.id,
    actorUserId: auth.user.id,
    reason,
    blockOwnerEmail,
    stripeAction,
    ownerEmail: onboarding?.owner_email ?? null,
    connectAccountId: connect?.stripe_account_id ?? null,
    connectEnforcementStatus,
  });
  if (!result.ok) return { error: result.error };
  redirect(`/tenants/${tenant.slug}?risk=playbook_${result.outcome}`);
}

export async function enforceConnectAccountAction(
  _prev: FraudPhase2FormState,
  formData: FormData,
): Promise<FraudPhase2FormState> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const reason = normalizePlaybookReason(String(formData.get('reason') ?? ''));
  const actionRaw = String(formData.get('stripe_action') ?? '').trim();
  const confirmed = String(formData.get('confirm') ?? '') === 'yes';
  const auth = await requirePlatformAdmin(`/tenants/${tenantSlug}`);
  const tenant = await resolveTenant(tenantId, tenantSlug);
  if (!tenant) return { error: 'Tenant not found.' };
  if (actionRaw !== 'restrict' && actionRaw !== 'reject') {
    return { error: 'Choose restrict or reject.' };
  }
  if (!reason) return { error: 'Enter a reason at least 3 characters long.' };
  if (!confirmed) return { error: 'Confirm the Stripe enforcement before running it.' };

  const admin = createAdminClient();
  const { data: connect } = await admin
    .from('tenant_stripe_connect_accounts')
    .select('stripe_account_id')
    .eq('tenant_id', tenant.id)
    .maybeSingle();

  const result = await enforceTenantConnectAccount(admin, {
    tenantId: tenant.id,
    actorUserId: auth.user.id,
    action: actionRaw,
    accountId: connect?.stripe_account_id ?? null,
    reason,
  });
  if (!result.ok) return { error: result.error };
  const flash =
    result.detail === 'rejected'
      ? 'connect_rejected'
      : result.detail === 'restricted'
        ? 'connect_restricted'
        : 'connect_enforcement_safe_fail';
  redirect(`/tenants/${tenant.slug}?risk=${flash}`);
}
