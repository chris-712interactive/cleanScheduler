'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { mcpTableMissing, revokeGrantForTenant } from '@/lib/mcp/store';
import { createAdminClient } from '@/lib/supabase/server';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';

function back(code: string): string {
  return `/settings/ai-apps?error=${encodeURIComponent(code)}`;
}

export async function revokeConnectedAiApp(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const grantId = String(formData.get('grant_id') ?? '').trim();
  if (!tenantSlug || !grantId) redirect(back('invalid'));

  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/ai-apps', {
    browserPathname: '/settings/ai-apps',
  });
  if (!canManageTeamInvitesAndRoles(membership.role)) redirect(back('forbidden'));

  const admin = createAdminClient();
  try {
    const revoked = await revokeGrantForTenant(admin, {
      grantId,
      tenantId: membership.tenantId,
    });
    if (!revoked) redirect(back('missing'));
  } catch (error) {
    const message =
      error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
    if (mcpTableMissing({ message })) redirect(back('migration'));
    redirect(back('save'));
  }

  revalidatePath('/tenant/settings/ai-apps', 'page');
  redirect('/settings/ai-apps?revoked=1');
}
