import { createAdminClient } from '@/lib/supabase/server';
import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import { parsePlatformPlanTier, type PlatformPlanTier } from '@/lib/billing/platformPlanTier';
import { isMissingFoundingSchema } from '@/lib/billing/foundingOffer';

export interface PlatformDashboardStats {
  activeTenants: number;
  tenantsOnTrial: number;
  newTenantsLast7Days: number;
  customerRecords: number;
  estimatedMrrCents: number;
  activePaidSubscriptions: number;
  adminGrantedSubscriptions: number;
  connectCompleteTenants: number;
  connectTrackedTenants: number;
  overdueTrials: OverdueTrialRow[];
  overdueTrialsError: string | null;
  overdueTrialsTruncated: boolean;
  foundingOffersError: string | null;
  statsError: string | null;
}

export const OVERDUE_TRIAL_LIST_LIMIT = 50;
export const AUDIT_WORKSPACE_DROPDOWN_LIMIT = 200;

export interface OverdueTrialRow {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  trialEndsAt: string;
  hasStripeSubscription: boolean;
}

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString();
}

export function isTrialPastEndDate(
  row: { status: string; trial_ends_at: string | null },
  nowMs: number,
): boolean {
  if (row.status !== 'trialing' || !row.trial_ends_at) return false;
  const ends = new Date(row.trial_ends_at).getTime();
  return Number.isFinite(ends) && ends < nowMs;
}

/**
 * Founding offers stay out of MRR until the offer window has ended and a first
 * payment is recorded. A missing founding table is treated as no founding rows.
 */
export function foundingOfferExcludedFromMrr(
  offer: { first_paid_at: string | null; offer_ends_at: string | null } | null | undefined,
  nowMs: number,
): boolean {
  if (!offer) return false;
  if (!offer.first_paid_at) return true;
  if (!offer.offer_ends_at) return true;
  const ends = new Date(offer.offer_ends_at).getTime();
  return !Number.isFinite(ends) || ends > nowMs;
}

export function monthlyRecurringCentsForAccount(row: {
  status: string;
  platform_plan: PlatformPlanTier | null;
  billing_interval: 'month' | 'year' | null;
  /** Set when a platform admin activated the plan without Checkout. */
  admin_granted_at: string | null;
  stripe_subscription_id?: string | null;
  foundingOfferExcluded?: boolean;
}): number {
  if (row.admin_granted_at) return 0;
  if (row.foundingOfferExcluded) return 0;
  if (row.status !== 'active') return 0;
  if (!row.stripe_subscription_id?.trim()) return 0;
  const tier = row.platform_plan ?? 'starter';
  const entitlements = PLATFORM_TIER_ENTITLEMENTS[tier];
  const monthlyUsd =
    row.billing_interval === 'year'
      ? entitlements.annualEffectiveMonthlyUsd
      : entitlements.monthlyPriceUsd;
  return Math.round(monthlyUsd * 100);
}

async function loadFoundingOffersByTenant(db: ReturnType<typeof createAdminClient>): Promise<{
  offers: Map<string, { first_paid_at: string | null; offer_ends_at: string | null }>;
  error: string | null;
}> {
  const offers = new Map<string, { first_paid_at: string | null; offer_ends_at: string | null }>();
  const { data, error } = await db
    .from('founding_offers')
    .select('tenant_id, first_paid_at, offer_ends_at');
  if (error) {
    if (isMissingFoundingSchema(error)) return { offers, error: null };
    return { offers, error: error.message };
  }
  for (const row of data ?? []) {
    offers.set(row.tenant_id, {
      first_paid_at: row.first_paid_at,
      offer_ends_at: row.offer_ends_at,
    });
  }
  return { offers, error: null };
}

function normalizeBillingAccount<T>(raw: T | T[] | null | undefined): T | null {
  if (raw == null) return null;
  return Array.isArray(raw) ? (raw[0] ?? null) : raw;
}

/**
 * Founder dashboard aggregates via service role (trusted admin routes only).
 */
export async function getPlatformDashboardStats(): Promise<PlatformDashboardStats> {
  const db = createAdminClient();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const [
    activeTenantsRes,
    trialRes,
    newTenantsRes,
    customersRes,
    billingRowsRes,
    connectRes,
    overdueRes,
    foundingLoad,
  ] = await Promise.all([
    db.from('tenants').select('*', { count: 'exact', head: true }).eq('is_active', true),
    db
      .from('tenant_billing_accounts')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'trialing'),
    db.from('tenants').select('*', { count: 'exact', head: true }).gte('created_at', daysAgoIso(7)),
    db.from('customers').select('*', { count: 'exact', head: true }),
    db
      .from('tenant_billing_accounts')
      .select(
        'tenant_id, status, platform_plan, billing_interval, admin_granted_at, stripe_subscription_id',
      )
      .in('status', ['active', 'trialing']),
    db.from('tenants').select('stripe_connect_status').eq('is_active', true),
    db
      .from('tenant_billing_accounts')
      .select(
        `
        tenant_id,
        trial_ends_at,
        stripe_subscription_id,
        tenants ( slug, name )
      `,
      )
      .eq('status', 'trialing')
      .lt('trial_ends_at', nowIso)
      .order('trial_ends_at', { ascending: true })
      .limit(OVERDUE_TRIAL_LIST_LIMIT + 1),
    loadFoundingOffersByTenant(db),
  ]);

  const safe = (res: { count?: number | null; error?: unknown }) =>
    res.error ? 0 : (res.count ?? 0);

  const foundingByTenant = foundingLoad.offers;
  const foundingOffersError = foundingLoad.error;
  let estimatedMrrCents = 0;
  let activePaidSubscriptions = 0;
  let adminGrantedSubscriptions = 0;
  for (const row of billingRowsRes.data ?? []) {
    if (row.admin_granted_at) adminGrantedSubscriptions += 1;
    if (foundingOffersError) continue;
    const tier = parsePlatformPlanTier(row.platform_plan) as PlatformPlanTier | null;
    const cents = monthlyRecurringCentsForAccount({
      status: row.status,
      platform_plan: tier,
      billing_interval: row.billing_interval,
      admin_granted_at: row.admin_granted_at,
      stripe_subscription_id: row.stripe_subscription_id,
      foundingOfferExcluded: foundingOfferExcludedFromMrr(
        foundingByTenant.get(row.tenant_id),
        nowMs,
      ),
    });
    if (cents > 0) {
      estimatedMrrCents += cents;
      activePaidSubscriptions += 1;
    }
  }

  const overdueTrials: OverdueTrialRow[] = [];
  const overdueRows = overdueRes.data ?? [];
  const overdueTrialsTruncated = overdueRows.length > OVERDUE_TRIAL_LIST_LIMIT;
  for (const row of overdueRows.slice(0, OVERDUE_TRIAL_LIST_LIMIT)) {
    if (!row.trial_ends_at) continue;
    const tenant = normalizeBillingAccount(
      row.tenants as
        { slug: string; name: string } | { slug: string; name: string }[] | null | undefined,
    );
    if (!tenant) continue;
    overdueTrials.push({
      tenantId: row.tenant_id,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      trialEndsAt: row.trial_ends_at,
      hasStripeSubscription: Boolean(row.stripe_subscription_id?.trim()),
    });
  }

  const connectRows = connectRes.data ?? [];
  const connectCompleteTenants = connectRows.filter(
    (row) => row.stripe_connect_status === 'complete',
  ).length;

  return {
    activeTenants: safe(activeTenantsRes),
    tenantsOnTrial: safe(trialRes),
    newTenantsLast7Days: safe(newTenantsRes),
    customerRecords: safe(customersRes),
    estimatedMrrCents,
    activePaidSubscriptions,
    adminGrantedSubscriptions,
    connectCompleteTenants,
    connectTrackedTenants: connectRows.length,
    overdueTrials,
    overdueTrialsError: overdueRes.error?.message ?? null,
    overdueTrialsTruncated,
    foundingOffersError,
    statsError:
      activeTenantsRes.error?.message ||
      trialRes.error?.message ||
      billingRowsRes.error?.message ||
      foundingOffersError,
  };
}

export function formatPlatformMrrLabel(mrrCents: number): string {
  if (mrrCents <= 0) return '$0';
  return `$${(mrrCents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export interface PlatformTenantSubscriptionRow {
  tenantSlug: string;
  tenantName: string;
  isActive: boolean;
  status: string;
  platformPlan: PlatformPlanTier | null;
  platformPlanLabel: string | null;
  billingInterval: 'month' | 'year' | null;
  monthlyRecurringCents: number;
  estimatedYtdCents: number;
  stripeSubscriptionId: string | null;
  trialEndsAt: string | null;
  activatedAt: string | null;
  adminGranted: boolean;
}

export interface PlatformAccountingSummary {
  estimatedMrrCents: number;
  activePaidSubscriptions: number;
  estimatedRevenueYtdCents: number;
  tenantSubscriptions: PlatformTenantSubscriptionRow[];
  foundingOffersError: string | null;
}

const MS_PER_MONTH = 30.4375 * 24 * 60 * 60 * 1000;

function yearStartUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
}

/** Estimated platform revenue YTD from active subscriptions and activation dates. */
function estimateYtdCentsForAccount(row: {
  status: string;
  activated_at: string | null;
  created_at: string;
  monthlyRecurringCents: number;
}): number {
  if (row.monthlyRecurringCents <= 0 || row.status !== 'active') return 0;

  const yearStart = yearStartUtc();
  const activated = row.activated_at ? new Date(row.activated_at) : null;
  const effectiveStart = activated && activated > yearStart ? activated : (activated ?? yearStart);
  const now = Date.now();
  if (effectiveStart.getTime() > now) return 0;

  const months = (now - effectiveStart.getTime()) / MS_PER_MONTH;
  return Math.round(row.monthlyRecurringCents * months);
}

/**
 * Founder accounting aggregates: MRR, estimated revenue YTD, and per-tenant subscriptions.
 */
export async function getPlatformAccountingSummary(): Promise<PlatformAccountingSummary> {
  const db = createAdminClient();
  const nowMs = Date.now();

  const [{ data, error }, foundingLoad] = await Promise.all([
    db
      .from('tenants')
      .select(
        `
      id,
      slug,
      name,
      is_active,
      tenant_billing_accounts (
        status,
        platform_plan,
        billing_interval,
        stripe_subscription_id,
        admin_granted_at,
        trial_ends_at,
        activated_at,
        created_at
      )
    `,
      )
      .order('slug', { ascending: true }),
    loadFoundingOffersByTenant(db),
  ]);

  if (error || !data) {
    return {
      estimatedMrrCents: 0,
      activePaidSubscriptions: 0,
      estimatedRevenueYtdCents: 0,
      tenantSubscriptions: [],
      foundingOffersError: foundingLoad.error,
    };
  }

  if (foundingLoad.error) {
    return {
      estimatedMrrCents: 0,
      activePaidSubscriptions: 0,
      estimatedRevenueYtdCents: 0,
      tenantSubscriptions: [],
      foundingOffersError: foundingLoad.error,
    };
  }

  const foundingByTenant = foundingLoad.offers;

  let estimatedMrrCents = 0;
  let activePaidSubscriptions = 0;
  let estimatedRevenueYtdCents = 0;
  const tenantSubscriptions: PlatformTenantSubscriptionRow[] = [];

  for (const tenant of data) {
    const billing = normalizeBillingAccount(tenant.tenant_billing_accounts);
    const tier = parsePlatformPlanTier(billing?.platform_plan) as PlatformPlanTier | null;
    const monthlyRecurringCents = billing
      ? monthlyRecurringCentsForAccount({
          status: billing.status,
          platform_plan: tier,
          billing_interval: billing.billing_interval,
          admin_granted_at: billing.admin_granted_at,
          stripe_subscription_id: billing.stripe_subscription_id,
          foundingOfferExcluded: foundingOfferExcludedFromMrr(
            foundingByTenant.get(tenant.id),
            nowMs,
          ),
        })
      : 0;

    if (monthlyRecurringCents > 0) {
      estimatedMrrCents += monthlyRecurringCents;
      activePaidSubscriptions += 1;
    }

    const estimatedYtdCents = billing
      ? estimateYtdCentsForAccount({
          status: billing.status,
          activated_at: billing.activated_at,
          created_at: billing.created_at,
          monthlyRecurringCents,
        })
      : 0;
    estimatedRevenueYtdCents += estimatedYtdCents;

    tenantSubscriptions.push({
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      isActive: tenant.is_active,
      status: billing?.status ?? 'none',
      platformPlan: tier,
      platformPlanLabel: tier ? PLATFORM_TIER_ENTITLEMENTS[tier].displayName : null,
      billingInterval: billing?.billing_interval ?? null,
      monthlyRecurringCents,
      estimatedYtdCents,
      stripeSubscriptionId: billing?.stripe_subscription_id ?? null,
      trialEndsAt: billing?.trial_ends_at ?? null,
      activatedAt: billing?.activated_at ?? null,
      adminGranted: Boolean(billing?.admin_granted_at),
    });
  }

  tenantSubscriptions.sort((a, b) => b.monthlyRecurringCents - a.monthlyRecurringCents);

  return {
    estimatedMrrCents,
    activePaidSubscriptions,
    estimatedRevenueYtdCents,
    tenantSubscriptions,
    foundingOffersError: null,
  };
}
