import type { SupabaseClient } from '@supabase/supabase-js';
import { sendEmailCampaignNow } from '@/lib/campaigns/sendCampaignBatch';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import type { Database } from '@/lib/supabase/database.types';

type AdminClient = SupabaseClient<Database>;

const DEFAULT_LIMIT = 3;

export interface DueScheduledCampaignResult {
  due: number;
  sent: number;
  failed: number;
  suppressed: boolean;
}

/**
 * Sends campaigns whose status is `scheduled` and whose `scheduled_at` has passed.
 * Outbound suppression leaves those rows scheduled so a later run can send them.
 * One campaign's failure does not stop the rest of the batch.
 */
export async function sendDueScheduledCampaigns(params: {
  admin: AdminClient;
  now?: Date;
  limit?: number;
  send?: typeof sendEmailCampaignNow;
}): Promise<DueScheduledCampaignResult> {
  const now = params.now ?? new Date();
  const limit = params.limit ?? DEFAULT_LIMIT;
  const send = params.send ?? sendEmailCampaignNow;

  const { data, error } = await params.admin
    .from('tenant_email_campaigns')
    .select('id, tenant_id, created_by_user_id')
    .eq('status', 'scheduled')
    .lte('scheduled_at', now.toISOString())
    .order('scheduled_at', { ascending: true })
    .limit(limit);

  if (error || !data) {
    throw new Error(error?.message ?? 'Could not load scheduled campaigns.');
  }

  if (isOutboundSuppressed()) {
    return { due: data.length, sent: 0, failed: 0, suppressed: true };
  }

  let sent = 0;
  let failed = 0;
  for (const row of data) {
    try {
      const result = await send({
        admin: params.admin,
        tenantId: row.tenant_id,
        campaignId: row.id,
        actorUserId: row.created_by_user_id,
      });
      if (result.ok) sent += 1;
      else if (result.suppressed) {
        return { due: data.length, sent, failed, suppressed: true };
      } else failed += 1;
    } catch (err) {
      failed += 1;
      console.error('[sendDueScheduledCampaigns] campaign failed:', row.id, err);
    }
  }

  return { due: data.length, sent, failed, suppressed: false };
}
