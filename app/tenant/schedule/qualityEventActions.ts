'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/server';
import { denyUnlessMembershipPermission } from '@/lib/tenant/assertMembershipPermission';
import {
  QUALITY_LOG_ERRORS,
  QUALITY_LOG_SAVED,
  qualityLogSaveError,
  type QualityEventKind,
} from '@/lib/visits/visitQualityEvents';

export type QualityLogState =
  { status: 'idle' } | { status: 'saved'; message: string } | { status: 'error'; message: string };

function kindFromForm(formData: FormData): QualityEventKind | null {
  const kind = String(formData.get('kind') ?? '').trim();
  if (kind === 'complaint' || kind === 'reclean') return kind;
  return null;
}

export async function logVisitQualityEventAction(
  _previous: QualityLogState,
  formData: FormData,
): Promise<QualityLogState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const kind = kindFromForm(formData);
  const note = String(formData.get('note') ?? '').trim();
  const cleanerRaw = String(formData.get('cleaner_user_id') ?? '').trim();
  if (!slug || !visitId || !kind) {
    return { status: 'error', message: QUALITY_LOG_ERRORS.invalid };
  }

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  if (await denyUnlessMembershipPermission(membership, 'schedule.manage')) {
    return { status: 'error', message: QUALITY_LOG_ERRORS.forbidden };
  }

  const admin = createAdminClient();
  const { data: visit } = await admin
    .from('tenant_scheduled_visits')
    .select('id, customer_id')
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (!visit) {
    return { status: 'error', message: QUALITY_LOG_ERRORS.missingVisit };
  }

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
    return { status: 'error', message: qualityLogSaveError(kind, error) };
  }

  revalidatePath(`/schedule/${visitId}`);
  revalidatePath(`/customers/${visit.customer_id}`);
  revalidatePath('/reports/quality');
  return { status: 'saved', message: QUALITY_LOG_SAVED[kind] };
}

export async function logComplaintAction(
  previous: QualityLogState,
  formData: FormData,
): Promise<QualityLogState> {
  formData.set('kind', 'complaint');
  return logVisitQualityEventAction(previous, formData);
}

export async function logRecleanAction(
  previous: QualityLogState,
  formData: FormData,
): Promise<QualityLogState> {
  formData.set('kind', 'reclean');
  return logVisitQualityEventAction(previous, formData);
}
