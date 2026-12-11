import { createAdminClient } from '@/lib/supabase/server';
import { maybeSendVisitReviewRequestEmail } from '@/lib/email/visitReviewRequestEmail';

const LOOKBACK_DAYS = 14;

/** Hourly sender for review requests whose delay has elapsed. Delay 0 stays on completion. */
export async function sendDueReviewRequests(): Promise<{
  tenants: number;
  considered: number;
  sent: number;
}> {
  const admin = createAdminClient();
  const { data: settings, error } = await admin
    .from('tenant_operational_settings')
    .select('tenant_id, review_request_delay_hours')
    .eq('email_notify_review_request', true)
    .gt('review_request_delay_hours', 0);

  if (error || !settings) {
    return { tenants: 0, considered: 0, sent: 0 };
  }

  const now = Date.now();
  let considered = 0;
  let sent = 0;

  for (const row of settings) {
    const delayHours = row.review_request_delay_hours ?? 0;
    if (delayHours <= 0) continue;
    const dueBefore = new Date(now - delayHours * 60 * 60 * 1000).toISOString();
    const dueAfter = new Date(
      now - (delayHours + LOOKBACK_DAYS * 24) * 60 * 60 * 1000,
    ).toISOString();

    const { data: visits } = await admin
      .from('tenant_scheduled_visits')
      .select('id, customer_id, visit_purpose, completed_at')
      .eq('tenant_id', row.tenant_id)
      .eq('status', 'completed')
      .lte('completed_at', dueBefore)
      .gte('completed_at', dueAfter)
      .limit(100);

    for (const visit of visits ?? []) {
      if (!visit.completed_at || visit.visit_purpose === 'consultation') continue;
      considered += 1;
      const result = await maybeSendVisitReviewRequestEmail(admin, {
        tenantId: row.tenant_id,
        visitId: visit.id,
        customerId: visit.customer_id,
        visitPurpose: visit.visit_purpose,
        completedAt: visit.completed_at,
        delivery: 'cron',
      });
      if (result.sent) sent += 1;
    }
  }

  return { tenants: settings.length, considered, sent };
}
