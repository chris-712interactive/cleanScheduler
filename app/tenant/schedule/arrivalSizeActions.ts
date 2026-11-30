'use server';

import { revalidatePath } from 'next/cache';
import { getAuthContext } from '@/lib/auth/session';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { applyArrivalSizeCheck } from '@/lib/booking/bookingSizeRecord';
import { isFieldEmployeeRole } from '@/lib/tenant/fieldEmployeeAccess';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { createAdminClient } from '@/lib/supabase/server';

function optionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export async function saveArrivalSizeAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  if (!slug || !visitId) return;
  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const auth = await getAuthContext();
  if (!auth) return;
  const admin = createAdminClient();
  const office = canManageTeamInvitesAndRoles(membership.role);
  if (!office && isFieldEmployeeRole(membership.role)) {
    const { data: assignees } = await admin
      .from('tenant_scheduled_visit_assignees')
      .select('user_id')
      .eq('visit_id', visitId);
    if (!(assignees ?? []).some((row) => row.user_id === auth.user.id)) return;
  } else if (!office) {
    return;
  }

  await applyArrivalSizeCheck(admin, {
    tenantId: membership.tenantId,
    visitId,
    actorUserId: auth.user.id,
    bedrooms: optionalNumber(String(formData.get('bedrooms') ?? '')),
    bathrooms: optionalNumber(String(formData.get('bathrooms') ?? '')),
    sqft: optionalNumber(String(formData.get('sqft') ?? '')),
  });
  revalidatePath(`/schedule/${visitId}`);
  revalidatePath('/settings/booking-requests/review');
}
