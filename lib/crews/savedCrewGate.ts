import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isRoutingFeatureEnabled,
  resolveTenantRoutingPlan,
  routingFeatureMessage,
  type RoutingPlanKey,
} from '@/lib/billing/entitlements';
import type { Database } from '@/lib/supabase/database.types';

export type SavedCrewsGate =
  | { enabled: true; plan: RoutingPlanKey }
  | { enabled: false; plan: RoutingPlanKey; message: string };

/** Same flag as multi-cleaner dispatch, including the paused-subscription lock. */
export async function readSavedCrewsGate(
  admin: SupabaseClient<Database>,
  tenantId: string,
): Promise<SavedCrewsGate> {
  const plan = await resolveTenantRoutingPlan(admin, tenantId);
  if (isRoutingFeatureEnabled(plan, 'multiCleanerDispatch')) {
    return { enabled: true, plan };
  }
  return {
    enabled: false,
    plan,
    message: routingFeatureMessage(plan, 'multiCleanerDispatch'),
  };
}
