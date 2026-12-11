import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

export type VisitAlertKind = 'visit_cancelled' | 'payment_failed' | 'low_rating';

export type VisitAlert = {
  id: string;
  kind: VisitAlertKind;
  title: string;
  body: string;
  createdAt: string;
};

function isMissingAlerts(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const text = error.message?.toLowerCase() ?? '';
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (text.includes('tenant_visit_alerts') && text.includes('does not exist'))
  );
}

export function visitAlertCopy(
  kind: VisitAlertKind,
  title: string,
): { title: string; body: string } {
  const name = title.trim() || 'Visit';
  if (kind === 'payment_failed') {
    return {
      title: `Payment failed: ${name}`,
      body: 'The visit stays on the schedule. Retry the payment, contact the client, or cancel the visit.',
    };
  }
  if (kind === 'low_rating') {
    return {
      title: `Low rating: ${name}`,
      body: 'A client rated this visit at or below the office threshold.',
    };
  }
  return {
    title: `Visit cancelled: ${name}`,
    body: cancellationNoticeBody({ customerNotified: true, cleanersNotified: true }),
  };
}

/** Office copy names only the people who were actually notified. */
export function cancellationNoticeBody(input: {
  customerNotified: boolean;
  cleanersNotified: boolean;
}): string {
  const off = 'This visit is off the schedule.';
  if (input.customerNotified && input.cleanersNotified) {
    return `The assigned cleaner and the customer are notified. ${off}`;
  }
  if (input.customerNotified) {
    return `The customer is notified. No cleaner was assigned. ${off}`;
  }
  if (input.cleanersNotified) {
    return `The assigned cleaner is notified. The customer has no email on file. ${off}`;
  }
  return `No cleaner was assigned, and the customer has no email on file. ${off}`;
}

export async function recordVisitAlert(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    kind: VisitAlertKind;
    visitTitle: string;
    userId: string | null;
    body?: string;
  },
): Promise<void> {
  const copy = visitAlertCopy(params.kind, params.visitTitle);
  const { error } = await admin.from('tenant_visit_alerts').insert({
    tenant_id: params.tenantId,
    visit_id: params.visitId,
    kind: params.kind,
    user_id: params.userId,
    title: copy.title,
    body: params.body ?? copy.body,
  });
  if (!error) return;
  const text = error.message.toLowerCase();
  if (error.code === '23505' || text.includes('duplicate') || isMissingAlerts(error)) return;
  console.error('[visitAlert] insert failed:', error.message);
}

export async function loadOpenVisitAlerts(
  admin: Admin,
  params: { tenantId: string; userId: string; office: boolean },
): Promise<VisitAlert[]> {
  let query = admin
    .from('tenant_visit_alerts')
    .select('id, kind, title, body, created_at')
    .eq('tenant_id', params.tenantId);
  query = params.office ? query.is('user_id', null) : query.eq('user_id', params.userId);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(8);
  if (error) {
    if (isMissingAlerts(error)) return [];
    console.error('[visitAlert] load failed:', error.message);
    return [];
  }
  return (data ?? []).map((row) => ({
    id: row.id,
    kind: row.kind === 'payment_failed' || row.kind === 'low_rating' ? row.kind : 'visit_cancelled',
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
  }));
}

export async function countPaymentFailedVisits(admin: Admin, tenantId: string): Promise<number> {
  const { count, error } = await admin
    .from('tenant_scheduled_visits')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('status', 'scheduled')
    .eq('schedule_risk', 'payment_failed');
  if (error) {
    if (isMissingColumnError(error, 'schedule_risk')) return 0;
    console.error('[visitAlert] risk count failed:', error.message);
    return 0;
  }
  return count ?? 0;
}
