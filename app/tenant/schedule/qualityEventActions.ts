'use server';

import { revalidatePath } from 'next/cache';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/server';

export async function logVisitQualityEventAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const kind = String(formData.get('kind') ?? '').trim();
  const note = String(formData.get('note') ?? '').trim();
  const cleanerRaw = String(formData.get('cleaner_user_id') ?? '').trim();
  if (!slug || !visitId || (kind !== 'complaint' && kind !== 'reclean')) return;

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  if (!hasMinimumTenantRole(membership.role, 'admin')) return;

  const admin = createAdminClient();
  const { data: visit } = await admin
    .from('tenant_scheduled_visits')
    .select('id, customer_id')
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (!visit) return;

  let cleanerUserId: string | null = null;
  if (cleanerRaw) {
    const { data: assignee } = await admin
      .from('tenant_scheduled_visit_assignees')
      .select('user_id')
      .eq('visit_id', visitId)
      .eq('user_id', cleanerRaw)
      .maybeSingle();
    if (assignee) cleanerUserId = cleanerRaw;
  }

  const auth = await getAuthContext();
  const { error } = await admin.from('tenant_visit_quality_events').insert({
    tenant_id: membership.tenantId,
    visit_id: visit.id,
    customer_id: visit.customer_id,
    cleaner_user_id: cleanerUserId,
    kind,
    note: note.slice(0, 2000) || null,
    created_by: auth?.user.id ?? null,
  });
  if (error) {
    console.error('[quality] log failed:', error.message);
    return;
  }
  revalidatePath(`/schedule/${visitId}`);
  revalidatePath('/reports/quality');
}
