'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import {
  assertTenantFeatureEnabled,
  featureGateErrorMessage,
} from '@/lib/billing/tenantFeatureGate';
import { toggleVisitChecklistItem } from '@/lib/visits/visitChecklistState';
import type { VisitChecklistItem } from '@/lib/visits/visitChecklist';
import { getAuthContext } from '@/lib/auth/session';
import { saveVisitProofPhotosFromForm } from '@/lib/visits/visitProofPhotos';
import { uploadFailureMessage } from '@/lib/images/imageFiles';
import { membershipHasPermission } from '@/lib/tenant/assertMembershipPermission';

export type VisitChecklistActionState = {
  error?: string;
  items?: VisitChecklistItem[];
};

export async function toggleVisitChecklistItemAction(
  _prev: VisitChecklistActionState,
  formData: FormData,
): Promise<VisitChecklistActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const itemId = String(formData.get('item_id') ?? '').trim();
  const done = String(formData.get('done') ?? '') === 'true';

  if (!slug || !visitId || !itemId) return { error: 'Missing checklist item.' };

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const admin = createAdminClient();
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const canManage = await membershipHasPermission(membership, 'schedule.manage');
  if (!canManage) {
    const { data: assignee } = await admin
      .from('tenant_scheduled_visit_assignees')
      .select('user_id')
      .eq('visit_id', visitId)
      .eq('user_id', auth.user.id)
      .maybeSingle();
    if (!assignee) {
      return { error: 'You cannot update this checklist.' };
    }
  }

  try {
    await assertTenantFeatureEnabled(admin, membership.tenantId, 'visitChecklists');
  } catch (error) {
    return {
      error: featureGateErrorMessage(error) ?? 'Visit checklists are not available on this plan.',
    };
  }

  const result = await toggleVisitChecklistItem(admin, {
    tenantId: membership.tenantId,
    visitId,
    itemId,
    done,
  });

  if ('error' in result) return { error: result.error };

  revalidatePath(`/schedule/${visitId}`);
  revalidatePath('/schedule');
  return { items: result };
}

export async function uploadChecklistProofPhotoAction(
  formData: FormData,
): Promise<{ error?: string; saved?: number }> {
  try {
    return await uploadChecklistProofPhoto(formData);
  } catch (error) {
    unstable_rethrow(error);
    return { error: uploadFailureMessage(error) };
  }
}

async function uploadChecklistProofPhoto(
  formData: FormData,
): Promise<{ error?: string; saved?: number }> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const itemId = String(formData.get('proof_photo_checklist_item_id') ?? '').trim();
  if (!slug || !visitId || !itemId) return { error: 'Missing checklist photo.' };

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };
  const admin = createAdminClient();

  try {
    await assertTenantFeatureEnabled(admin, membership.tenantId, 'visitChecklists');
    await assertTenantFeatureEnabled(admin, membership.tenantId, 'proofOfServicePhotos');
  } catch (error) {
    unstable_rethrow(error);
    return {
      error: featureGateErrorMessage(error) ?? 'Proof photos are not available on this plan.',
    };
  }

  const { data: visit } = await admin
    .from('tenant_scheduled_visits')
    .select('id, status')
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (!visit || visit.status === 'cancelled') return { error: 'Visit not found.' };

  const canManage = await membershipHasPermission(membership, 'schedule.manage');
  if (!canManage) {
    const { data: assignee } = await admin
      .from('tenant_scheduled_visit_assignees')
      .select('user_id')
      .eq('visit_id', visitId)
      .eq('user_id', auth.user.id)
      .maybeSingle();
    if (!assignee) return { error: 'You are not assigned to this visit.' };
  }

  const photoResult = await saveVisitProofPhotosFromForm(admin, {
    tenantId: membership.tenantId,
    visitId,
    uploadedByUserId: auth.user.id,
    formData,
  });
  if (photoResult.error) return { error: photoResult.error };
  revalidatePath(`/schedule/${visitId}`);
  return { saved: photoResult.saved };
}
