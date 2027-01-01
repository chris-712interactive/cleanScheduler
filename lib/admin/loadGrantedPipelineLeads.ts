import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { grantedLeadNeedsReview } from '@/lib/admin/pipelineGrantDisplay';

type Admin = SupabaseClient<Database>;

export async function loadAdminGrantedTenantIds(
  admin: Admin,
  tenantIds: string[],
): Promise<Set<string>> {
  const granted = new Set<string>();
  if (tenantIds.length === 0) return granted;

  const { data, error } = await admin
    .from('tenant_billing_accounts')
    .select('tenant_id, admin_granted_at')
    .in('tenant_id', tenantIds)
    .not('admin_granted_at', 'is', null);

  if (error) return granted;
  for (const row of data ?? []) {
    if (row.admin_granted_at) granted.add(row.tenant_id);
  }
  return granted;
}

export async function loadGrantedLeadsForReview(admin: Admin): Promise<
  Array<{
    leadId: string;
    businessName: string;
    tenantId: string;
    stage: string;
  }>
> {
  const { data: leads, error } = await admin
    .from('platform_sales_leads')
    .select('id, business_name, tenant_id, stage')
    .not('tenant_id', 'is', null)
    .eq('stage', 'trial')
    .limit(400);

  if (error || !leads?.length) return [];

  const tenantIds = leads.map((lead) => lead.tenant_id).filter((id): id is string => Boolean(id));
  const granted = await loadAdminGrantedTenantIds(admin, tenantIds);

  return leads
    .filter(
      (lead) =>
        lead.tenant_id &&
        grantedLeadNeedsReview({
          stage: lead.stage,
          adminGrantedAt: granted.has(lead.tenant_id) ? 'granted' : null,
        }),
    )
    .map((lead) => ({
      leadId: lead.id,
      businessName: lead.business_name,
      tenantId: lead.tenant_id as string,
      stage: lead.stage,
    }));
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
