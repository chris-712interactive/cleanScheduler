import type { SupabaseClient } from '@supabase/supabase-js';
import type { TenantRole } from '@/lib/auth/types';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

/** Owners and admins can preview any series. A field employee only sees a visit they are assigned to now. */
export function mayReadSeriesPreview(role: TenantRole, assignedToVisit: boolean): boolean {
  if (role === 'owner' || role === 'admin') return true;
  if (role === 'employee') return assignedToVisit;
  return false;
}

export async function fieldEmployeeAssignedToVisit(
  admin: Admin,
  params: { tenantId: string; userId: string; visitId: string },
): Promise<boolean> {
  const { data: visit } = await admin
    .from('tenant_scheduled_visits')
    .select('id')
    .eq('id', params.visitId)
    .eq('tenant_id', params.tenantId)
    .maybeSingle();
  if (!visit) return false;
  const { data: assignee } = await admin
    .from('tenant_scheduled_visit_assignees')
    .select('user_id')
    .eq('visit_id', params.visitId)
    .eq('user_id', params.userId)
    .maybeSingle();
  return Boolean(assignee);
}
