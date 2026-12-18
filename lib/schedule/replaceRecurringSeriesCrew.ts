import type { SupabaseClient } from '@supabase/supabase-js';
import { ineligibleScheduleMessage } from '@/lib/schedule/scheduleEligibility';
import { replaceFutureSeriesAssignees } from '@/lib/schedule/seriesSavedCrew';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

const USER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type ReplaceSeriesCrewResult =
  | { ok: true; visitIds: string[]; changed: boolean; stored: boolean }
  | { ok: false; error: string };

/**
 * Sets one active member on every future scheduled visit of a series.
 * Does not email. Callers send one series summary after every write succeeds.
 */
export async function replaceFutureRecurringSeriesCrew(
  admin: Admin,
  params: { tenantId: string; ruleId: string; assigneeUserId: string },
): Promise<ReplaceSeriesCrewResult> {
  const assigneeUserId = params.assigneeUserId.trim();
  if (!USER_ID_RE.test(assigneeUserId)) {
    return { ok: false, error: 'Choose a team member.' };
  }

  const { data: member } = await admin
    .from('tenant_memberships')
    .select('user_id')
    .eq('tenant_id', params.tenantId)
    .eq('user_id', assigneeUserId)
    .eq('is_active', true)
    .maybeSingle();
  if (!member) return { ok: false, error: 'Choose an active team member in this workspace.' };

  const blocked = await ineligibleScheduleMessage(
    admin,
    params.tenantId,
    [assigneeUserId],
    'service',
  );
  if (blocked) return { ok: false, error: blocked };

  return replaceFutureSeriesAssignees(admin, {
    tenantId: params.tenantId,
    ruleId: params.ruleId,
    assigneeUserIds: [assigneeUserId],
  });
}
