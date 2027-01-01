import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { chunkIds } from '@/lib/admin/chunkIds';
import { grantedLeadNeedsReview } from '@/lib/admin/pipelineGrantDisplay';

type Admin = SupabaseClient<Database>;

export async function loadAdminGrantedTenantIds(
  admin: Admin,
  tenantIds: string[],
): Promise<{ granted: Set<string>; error: string | null }> {
  const granted = new Set<string>();
  if (tenantIds.length === 0) return { granted, error: null };

  for (const chunk of chunkIds(tenantIds, 100)) {
    const { data, error } = await admin
      .from('tenant_billing_accounts')
      .select('tenant_id, admin_granted_at')
      .in('tenant_id', chunk)
      .not('admin_granted_at', 'is', null)
      .order('tenant_id', { ascending: true });

    if (error) return { granted: new Set(), error: error.message };
    for (const row of data ?? []) {
      if (row.admin_granted_at) granted.add(row.tenant_id);
    }
  }
  return { granted, error: null };
}

export async function loadGrantedLeadsForReview(
  admin: Admin,
  options?: { assignedTo?: string },
): Promise<{
  leads: Array<{
    leadId: string;
    businessName: string;
    tenantId: string;
    stage: string;
  }>;
  error: string | null;
}> {
  let query = admin
    .from('platform_sales_leads')
    .select('id, business_name, tenant_id, stage, assigned_to_user_id')
    .not('tenant_id', 'is', null)
    .eq('stage', 'trial')
    .order('business_name', { ascending: true })
    .limit(400);

  if (options?.assignedTo) {
    query = query.eq('assigned_to_user_id', options.assignedTo);
  }

  const { data: leads, error } = await query;
  if (error) return { leads: [], error: error.message };
  if (!leads?.length) return { leads: [], error: null };

  const tenantIds = leads.map((lead) => lead.tenant_id).filter((id): id is string => Boolean(id));
  const grantedLookup = await loadAdminGrantedTenantIds(admin, tenantIds);
  if (grantedLookup.error) return { leads: [], error: grantedLookup.error };

  return {
    error: null,
    leads: leads
      .filter(
        (lead) =>
          lead.tenant_id &&
          grantedLeadNeedsReview({
            stage: lead.stage,
            adminGrantedAt: grantedLookup.granted.has(lead.tenant_id) ? 'granted' : null,
          }),
      )
      .map((lead) => ({
        leadId: lead.id,
        businessName: lead.business_name,
        tenantId: lead.tenant_id as string,
        stage: lead.stage,
      })),
  };
}

/**
 * Record that an admin grant happened. The stored pipeline stage stays as it is
 * because `granted` is not a database stage. The board labels the lead Granted
 * from `admin_granted_at`. Existing granted workspaces are listed for review
 * and are not updated here.
 */
export async function logSalesLeadGrantedForTenant(
  admin: Admin,
  input: { tenantId: string; actorUserId: string },
): Promise<void> {
  const { data: lead } = await admin
    .from('platform_sales_leads')
    .select('id, stage')
    .eq('tenant_id', input.tenantId)
    .maybeSingle();
  if (!lead) return;

  await admin.from('platform_sales_activities').insert({
    lead_id: lead.id,
    actor_user_id: input.actorUserId,
    kind: 'note',
    title: 'Admin granted a plan',
    body: 'This workspace is on an admin-granted plan. The pipeline shows Granted. The stored stage was left unchanged for review.',
  });
}
