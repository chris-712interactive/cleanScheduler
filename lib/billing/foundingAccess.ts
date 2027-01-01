import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  resolveTenantSubscriptionAccess,
  type TenantSubscriptionAccess,
  type TenantSubscriptionAccessInput,
} from '@/lib/billing/tenantSubscriptionAccess';
import {
  foundingPaidAccessActive,
  foundingShouldLock,
  loadFoundingOffer,
  type FoundingOfferRow,
} from '@/lib/billing/foundingOffer';

type Admin = SupabaseClient<Database>;

export function overlayFoundingSubscriptionAccess(
  access: TenantSubscriptionAccess,
  offer: FoundingOfferRow | null | undefined,
  now: Date = new Date(),
): TenantSubscriptionAccess {
  if (!offer) return access;
  if (foundingShouldLock(offer, now)) return 'suspended';
  if (foundingPaidAccessActive(offer, now)) {
    if (access === 'past_due') return 'past_due';
    return 'active';
  }
  return access;
}

export async function resolveTenantSubscriptionAccessWithFounding(
  admin: Admin,
  tenantId: string,
  input: TenantSubscriptionAccessInput,
): Promise<TenantSubscriptionAccess> {
  const access = resolveTenantSubscriptionAccess(input);
  try {
    const loaded = await loadFoundingOffer(admin, tenantId);
    if (loaded.schemaMissing) return access;
    return overlayFoundingSubscriptionAccess(access, loaded.offer, input.now);
  } catch {
    return access;
  }
}
