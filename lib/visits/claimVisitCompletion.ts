import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

/**
 * Marks a scheduled visit completed only when it is still scheduled.
 * A second simultaneous completion gets `claimed: false` and must not bill.
 */
export async function claimVisitCompletion(
  admin: Admin,
  input: { tenantId: string; visitId: string; completedAt: string; actorUserId: string },
): Promise<{ claimed: boolean; error: string | null }> {
  const { data, error } = await admin
    .from('tenant_scheduled_visits')
    .update({
      status: 'completed',
      completed_at: input.completedAt,
      completed_by_user_id: input.actorUserId,
      updated_at: input.completedAt,
    })
    .eq('id', input.visitId)
    .eq('tenant_id', input.tenantId)
    .eq('status', 'scheduled')
    .select('id')
    .maybeSingle();

  if (error) return { claimed: false, error: error.message };
  return { claimed: Boolean(data?.id), error: null };
}

export async function releaseVisitCompletionClaim(
  admin: Admin,
  input: { tenantId: string; visitId: string },
): Promise<void> {
  await admin
    .from('tenant_scheduled_visits')
    .update({
      status: 'scheduled',
      completed_at: null,
      completed_by_user_id: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.visitId)
    .eq('tenant_id', input.tenantId)
    .eq('status', 'completed');
}
