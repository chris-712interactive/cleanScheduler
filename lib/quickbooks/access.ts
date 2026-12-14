import type { SupabaseClient } from '@supabase/supabase-js';
import {
  entitlementPlanFromBillingRow,
  isFeatureEnabled,
  type EntitlementPlanKey,
} from '@/lib/billing/entitlements';
import { STRIPE_SUBSCRIPTION_STATUS_COLUMN } from '@/lib/billing/loadTextingBilling';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';

export const QUICKBOOKS_PAUSED_MESSAGE =
  'This subscription is paused. Resume it from Billing to sync QuickBooks.';

type Admin = SupabaseClient<Database>;

export type QuickBooksSettingsBlock =
  'paused' | 'upgrade' | 'missing-schema' | 'misconfigured' | 'coming-soon' | 'ready';

/** Order the integrations page uses. Paused wins over the plan upgrade. */
export function quickBooksSettingsBlock(input: {
  paused: boolean;
  entitled: boolean;
  schemaMissing: boolean;
  misconfigured: boolean;
  configured: boolean;
}): QuickBooksSettingsBlock {
  if (input.paused) return 'paused';
  if (!input.entitled) return 'upgrade';
  if (input.schemaMissing) return 'missing-schema';
  if (input.misconfigured) return 'misconfigured';
  if (!input.configured) return 'coming-soon';
  return 'ready';
}

export function isQuickBooksSyncAllowed(input: {
  plan: EntitlementPlanKey;
  stripeSubscriptionStatus?: string | null;
}): boolean {
  if ((input.stripeSubscriptionStatus ?? '').trim().toLowerCase() === 'paused') return false;
  return isFeatureEnabled(input.plan, 'quickbooksSync');
}

/**
 * Business and Pro only. Trial, Starter, and a paused Stripe subscription are off.
 * A billing read error fails closed. A database that predates the raw Stripe
 * status column keeps the mapped plan, which still blocks trial and Starter.
 */
export async function loadQuickBooksSyncAccess(
  admin: Admin,
  tenantId: string,
): Promise<{ plan: EntitlementPlanKey; paused: boolean; allowed: boolean }> {
  const first = await admin
    .from('tenant_billing_accounts')
    .select('status, platform_plan, stripe_subscription_status')
    .eq('tenant_id', tenantId)
    .maybeSingle();

  let status: string | null = null;
  let platformPlan: string | null = null;
  let raw: string | null = null;

  if (!first.error) {
    status = first.data?.status ?? null;
    platformPlan = first.data?.platform_plan ?? null;
    raw = first.data?.stripe_subscription_status ?? null;
  } else if (isMissingColumnError(first.error, STRIPE_SUBSCRIPTION_STATUS_COLUMN)) {
    const second = await admin
      .from('tenant_billing_accounts')
      .select('status, platform_plan')
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (second.error) return { plan: 'trial', paused: false, allowed: false };
    status = second.data?.status ?? null;
    platformPlan = second.data?.platform_plan ?? null;
  } else {
    return { plan: 'trial', paused: false, allowed: false };
  }

  const plan = entitlementPlanFromBillingRow({
    status,
    platform_plan: platformPlan,
    stripe_subscription_status: raw,
  });
  const paused = (raw ?? '').trim().toLowerCase() === 'paused';
  return {
    plan,
    paused,
    allowed: isQuickBooksSyncAllowed({ plan, stripeSubscriptionStatus: raw }),
  };
}
