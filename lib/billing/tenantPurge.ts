import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { getStripe } from '@/lib/stripe/server';
import { revokePlaidBankLink } from '@/lib/plaid/revokePlaidBankLink';

/** Days after free trial ends before a never-activated workspace is hard-deleted. */
export const UNCONVERTED_TRIAL_PURGE_GRACE_DAYS = 30;

/** Days after platform cancel before an activated workspace is hard-deleted. */
export const CANCELED_WORKSPACE_PURGE_GRACE_DAYS = 30;

export type TenantPurgeReason =
  'auto_unconverted_trial' | 'auto_canceled_retention' | 'owner_requested' | 'admin_requested';

type Admin = SupabaseClient<Database>;

export interface TenantBillingPurgeSnapshot {
  activated_at: string | null;
  trial_ends_at: string | null;
  status?: Database['public']['Enums']['tenant_billing_status'] | null;
  canceled_at?: string | null;
  stripe_subscription_id?: string | null;
  stripe_customer_id?: string | null;
}

export interface TenantPurgeStatus {
  /** Workspace never converted to a paid/active subscription. */
  neverActivated: boolean;
  /** Activated workspace with billing status canceled (retention countdown). */
  canceledRetention: boolean;
  /** When automatic purge runs, if applicable. */
  autoPurgeAt: Date | null;
  /** Whole days until auto purge; 0 when purge is due or overdue. */
  daysUntilAutoPurge: number | null;
  /** True when auto purge date is today or in the past. */
  autoPurgeOverdue: boolean;
}

function daysUntil(target: Date, now: Date): number {
  const msUntil = target.getTime() - now.getTime();
  return Math.max(0, Math.ceil(msUntil / (1000 * 60 * 60 * 24)));
}

export function trialAutoPurgeAt(trialEndsAt: string | null | undefined): Date | null {
  if (!trialEndsAt) return null;
  const trialEnd = new Date(trialEndsAt);
  if (Number.isNaN(trialEnd.getTime())) return null;
  const purgeAt = new Date(trialEnd);
  purgeAt.setUTCDate(purgeAt.getUTCDate() + UNCONVERTED_TRIAL_PURGE_GRACE_DAYS);
  return purgeAt;
}

export function canceledAutoPurgeAt(
  canceledAt: string | null | undefined,
  graceDays: number = CANCELED_WORKSPACE_PURGE_GRACE_DAYS,
): Date | null {
  if (!canceledAt) return null;
  const canceled = new Date(canceledAt);
  if (Number.isNaN(canceled.getTime())) return null;
  const purgeAt = new Date(canceled);
  purgeAt.setUTCDate(purgeAt.getUTCDate() + graceDays);
  return purgeAt;
}

export function getTenantPurgeStatus(
  billing: TenantBillingPurgeSnapshot | null | undefined,
  now: Date = new Date(),
  options?: { canceledGraceDays?: number },
): TenantPurgeStatus {
  const neverActivated = !billing?.activated_at;

  if (neverActivated) {
    const autoPurgeAt = trialAutoPurgeAt(billing?.trial_ends_at);
    if (!autoPurgeAt) {
      return {
        neverActivated: true,
        canceledRetention: false,
        autoPurgeAt: null,
        daysUntilAutoPurge: null,
        autoPurgeOverdue: false,
      };
    }
    const msUntil = autoPurgeAt.getTime() - now.getTime();
    return {
      neverActivated: true,
      canceledRetention: false,
      autoPurgeAt,
      daysUntilAutoPurge: daysUntil(autoPurgeAt, now),
      autoPurgeOverdue: msUntil <= 0,
    };
  }

  const isCanceled = billing?.status === 'canceled';
  const autoPurgeAt = isCanceled
    ? canceledAutoPurgeAt(billing?.canceled_at, options?.canceledGraceDays)
    : null;
  if (!isCanceled || !autoPurgeAt) {
    return {
      neverActivated: false,
      canceledRetention: false,
      autoPurgeAt: null,
      daysUntilAutoPurge: null,
      autoPurgeOverdue: false,
    };
  }

  const msUntil = autoPurgeAt.getTime() - now.getTime();
  return {
    neverActivated: false,
    canceledRetention: true,
    autoPurgeAt,
    daysUntilAutoPurge: daysUntil(autoPurgeAt, now),
    autoPurgeOverdue: msUntil <= 0,
  };
}

function laterIso(
  left: string | null | undefined,
  right: string | null | undefined,
): string | null {
  if (!left) return right ?? null;
  if (!right) return left;
  return new Date(left).getTime() >= new Date(right).getTime() ? left : right;
}

export function isEligibleForUnconvertedTrialAutoPurge(
  billing: TenantBillingPurgeSnapshot,
  now: Date = new Date(),
): boolean {
  if (billing.activated_at) return false;
  const purgeAt = trialAutoPurgeAt(billing.trial_ends_at);
  if (!purgeAt) return false;
  return purgeAt.getTime() <= now.getTime();
}

export function isEligibleForCanceledWorkspaceAutoPurge(
  billing: TenantBillingPurgeSnapshot,
  now: Date = new Date(),
  graceDays: number = CANCELED_WORKSPACE_PURGE_GRACE_DAYS,
): boolean {
  if (!billing.activated_at) return false;
  if (billing.status !== 'canceled') return false;
  const purgeAt = canceledAutoPurgeAt(billing.canceled_at, graceDays);
  if (!purgeAt) return false;
  return purgeAt.getTime() <= now.getTime();
}

export function isCanceledForAdminPurge(billing: TenantBillingPurgeSnapshot | null): boolean {
  return billing?.status === 'canceled';
}

export async function findTenantIdsForUnconvertedTrialAutoPurge(
  admin: Admin,
  now: Date = new Date(),
): Promise<string[]> {
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - UNCONVERTED_TRIAL_PURGE_GRACE_DAYS);

  const { data, error } = await admin
    .from('tenant_billing_accounts')
    .select('tenant_id')
    .is('activated_at', null)
    .not('trial_ends_at', 'is', null)
    .lte('trial_ends_at', cutoff.toISOString());

  if (error) {
    throw new Error(error.message);
  }

  const { foundingPaidTenantIds, foundingPendingFirstPaymentTenantIds } =
    await import('@/lib/billing/foundingLifecycle');
  const paidFounding = await foundingPaidTenantIds(admin);
  const pendingFirstPayment = await foundingPendingFirstPaymentTenantIds(admin);
  return [
    ...new Set(
      (data ?? [])
        .map((row) => row.tenant_id)
        .filter((id) => !paidFounding.has(id) && !pendingFirstPayment.has(id)),
    ),
  ];
}

export async function findTenantIdsForCanceledWorkspaceAutoPurge(
  admin: Admin,
  now: Date = new Date(),
): Promise<string[]> {
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - CANCELED_WORKSPACE_PURGE_GRACE_DAYS);
  const foundingCutoff = new Date(now);
  foundingCutoff.setUTCDate(foundingCutoff.getUTCDate() - 90);

  const { data, error } = await admin
    .from('tenant_billing_accounts')
    .select('tenant_id, canceled_at')
    .eq('status', 'canceled')
    .not('activated_at', 'is', null)
    .not('canceled_at', 'is', null);

  if (error) {
    throw new Error(error.message);
  }

  const { foundingPaidTenantIds, foundingOfferEndsAtByTenant } =
    await import('@/lib/billing/foundingLifecycle');
  const paidFounding = await foundingPaidTenantIds(admin);
  const foundingEnds = await foundingOfferEndsAtByTenant(admin);
  const ids = new Set<string>();
  for (const row of data ?? []) {
    if (paidFounding.has(row.tenant_id)) {
      const offerEnd = foundingEnds.get(row.tenant_id);
      const ends = laterIso(offerEnd, row.canceled_at);
      if (ends && new Date(ends).getTime() <= foundingCutoff.getTime()) {
        ids.add(row.tenant_id);
      }
      continue;
    }
    if (row.canceled_at && new Date(row.canceled_at).getTime() <= cutoff.getTime()) {
      ids.add(row.tenant_id);
    }
  }
  return [...ids];
}

async function cancelStripeSubscriptionIfPresent(
  stripeSubscriptionId: string | null | undefined,
): Promise<void> {
  const subId = stripeSubscriptionId?.trim();
  if (!subId) return;

  const stripe = getStripe();
  if (!stripe) return;

  try {
    const sub = await stripe.subscriptions.retrieve(subId);
    if (sub.status !== 'canceled' && sub.status !== 'incomplete_expired') {
      await stripe.subscriptions.cancel(subId);
    }
  } catch {
    // Best-effort cleanup before tenant delete.
  }
}

/**
 * Hard-delete a tenant workspace and cascade tenant-scoped data.
 * Does not delete Supabase Auth users (they may belong to other workspaces).
 */
export async function purgeTenantWorkspace(
  admin: Admin,
  tenantId: string,
  options: {
    reason: TenantPurgeReason;
    actorUserId?: string | null;
  },
): Promise<{ deleted: boolean; slug: string | null }> {
  const [{ data: tenant }, { data: billing }] = await Promise.all([
    admin.from('tenants').select('id, slug, name').eq('id', tenantId).maybeSingle(),
    admin
      .from('tenant_billing_accounts')
      .select(
        'activated_at, trial_ends_at, status, canceled_at, stripe_subscription_id, stripe_customer_id',
      )
      .eq('tenant_id', tenantId)
      .maybeSingle(),
  ]);

  if (!tenant) {
    return { deleted: false, slug: null };
  }

  if (options.reason === 'auto_unconverted_trial') {
    const { foundingUsesNinetyDayRetention, loadFoundingOffer } =
      await import('@/lib/billing/foundingOffer');
    const founding = await loadFoundingOffer(admin, tenantId);
    const { foundingFirstPaymentPending } = await import('@/lib/billing/foundingOffer');
    if (
      foundingUsesNinetyDayRetention(founding.offer) ||
      foundingFirstPaymentPending(founding.offer)
    ) {
      return { deleted: false, slug: tenant.slug };
    }
    if (!billing || !isEligibleForUnconvertedTrialAutoPurge(billing)) {
      return { deleted: false, slug: tenant.slug };
    }
  }

  if (options.reason === 'auto_canceled_retention') {
    const { foundingRetentionDaysForTenant, foundingOfferEndsAtByTenant } =
      await import('@/lib/billing/foundingLifecycle');
    const graceDays = await foundingRetentionDaysForTenant(admin, tenantId);
    const foundingEnds = await foundingOfferEndsAtByTenant(admin);
    const retentionStart = laterIso(foundingEnds.get(tenantId), billing?.canceled_at ?? null);
    const billingForPurge = billing ? { ...billing, canceled_at: retentionStart } : billing;
    if (
      !billingForPurge ||
      !isEligibleForCanceledWorkspaceAutoPurge(billingForPurge, new Date(), graceDays)
    ) {
      return { deleted: false, slug: tenant.slug };
    }
  }

  if (options.reason === 'admin_requested') {
    if (!billing || !isCanceledForAdminPurge(billing)) {
      return { deleted: false, slug: tenant.slug };
    }
  }

  await cancelStripeSubscriptionIfPresent(billing?.stripe_subscription_id);

  try {
    await revokePlaidBankLink(admin, tenantId, {
      reason: 'workspace_purged',
      skipLocalUpdate: true,
    });
  } catch (error) {
    console.error('[purgeTenantWorkspace] Plaid revoke failed', tenantId, error);
  }

  await admin.from('audit_log_entries').insert({
    actor_user_id: options.actorUserId ?? null,
    action: 'tenant.workspace_purged',
    target_tenant_id: tenantId,
    payload: {
      reason: options.reason,
      tenant_slug: tenant.slug,
      tenant_name: tenant.name,
      never_activated: !billing?.activated_at,
      trial_ends_at: billing?.trial_ends_at ?? null,
      canceled_at: billing?.canceled_at ?? null,
      billing_status: billing?.status ?? null,
    },
  });

  const { error } = await admin.from('tenants').delete().eq('id', tenantId);
  if (error) {
    throw new Error(error.message);
  }

  return { deleted: true, slug: tenant.slug };
}

export async function purgeUnconvertedTrialWorkspaces(
  admin: Admin,
): Promise<{ purgedTenantIds: string[]; skippedTenantIds: string[] }> {
  const tenantIds = await findTenantIdsForUnconvertedTrialAutoPurge(admin);
  const purgedTenantIds: string[] = [];
  const skippedTenantIds: string[] = [];

  for (const tenantId of tenantIds) {
    const result = await purgeTenantWorkspace(admin, tenantId, {
      reason: 'auto_unconverted_trial',
    });
    if (result.deleted) {
      purgedTenantIds.push(tenantId);
    } else {
      skippedTenantIds.push(tenantId);
    }
  }

  return { purgedTenantIds, skippedTenantIds };
}

export async function purgeCanceledWorkspaces(
  admin: Admin,
): Promise<{ purgedTenantIds: string[]; skippedTenantIds: string[] }> {
  const tenantIds = await findTenantIdsForCanceledWorkspaceAutoPurge(admin);
  const purgedTenantIds: string[] = [];
  const skippedTenantIds: string[] = [];

  for (const tenantId of tenantIds) {
    const result = await purgeTenantWorkspace(admin, tenantId, {
      reason: 'auto_canceled_retention',
    });
    if (result.deleted) {
      purgedTenantIds.push(tenantId);
    } else {
      skippedTenantIds.push(tenantId);
    }
  }

  return { purgedTenantIds, skippedTenantIds };
}

export function formatAutoPurgeDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
