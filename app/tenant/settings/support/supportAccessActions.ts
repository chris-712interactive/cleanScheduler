'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { clearedMasqueradeAppMetadata } from '@/lib/auth/masqueradeSession';
import { getAuthContext } from '@/lib/auth/session';
import {
  endedSupportSessionsFromRevoke,
  parseSupportConsentDuration,
  supportSchemaMissing,
} from '@/lib/auth/supportConsent';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { canManagePlatformSupportTickets } from '@/lib/tenant/platformSupportAccess';

function returnTo(code: string): string {
  return `/settings/support?error=${code}`;
}

export async function grantTenantSupportAccessAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const minutes = parseSupportConsentDuration(String(formData.get('duration_minutes') ?? ''));
  if (!tenantSlug || !minutes) {
    redirect(returnTo('duration'));
  }

  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/support');
  if (!canManagePlatformSupportTickets(membership.role)) {
    redirect(returnTo('forbidden'));
  }

  const auth = await getAuthContext();
  if (!auth?.user.id) {
    redirect(returnTo('forbidden'));
  }

  const admin = createAdminClient();
  const { error } = await admin.rpc('grant_tenant_support_access', {
    p_tenant: membership.tenantId,
    p_actor: auth.user.id,
    p_minutes: minutes,
  });
  if (error) {
    if (supportSchemaMissing(error)) redirect(returnTo('unavailable'));
    if (/already active/i.test(error.message)) redirect(returnTo('active'));
    redirect(returnTo('grant'));
  }

  revalidatePath('/settings/support');
  revalidatePath('/audit');
  redirect('/settings/support?access=granted');
}

export async function revokeTenantSupportAccessAction(
  prev: { error?: string },
  formData: FormData,
): Promise<{ error?: string }> {
  void prev;
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!tenantSlug) return { error: 'Choose a workspace before ending support access.' };

  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/support');
  if (!canManagePlatformSupportTickets(membership.role)) {
    return { error: 'Only an owner or admin can end support access.' };
  }

  const auth = await getAuthContext();
  if (!auth?.user.id) {
    return { error: 'Sign in again before ending support access.' };
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('revoke_tenant_support_access', {
    p_tenant: membership.tenantId,
    p_actor: auth.user.id,
  });
  if (error) {
    if (supportSchemaMissing(error)) {
      return { error: 'Support access controls are not available yet.' };
    }
    return { error: 'Support access could not be ended. Try again.' };
  }

  const ended = endedSupportSessionsFromRevoke(data);
  const staffIds = [...new Set(ended.map((row) => row.adminUserId))];
  let metadataFailed = false;
  for (const staffId of staffIds) {
    const { data: userRes, error: userError } = await admin.auth.admin.getUserById(staffId);
    if (userError || !userRes.user) {
      metadataFailed = true;
      continue;
    }
    const target = userRes.user.app_metadata?.masquerade_target_tenant_id;
    if (target !== membership.tenantId) continue;
    const { error: metaError } = await admin.auth.admin.updateUserById(staffId, {
      app_metadata: clearedMasqueradeAppMetadata(),
    });
    if (metaError) metadataFailed = true;
  }

  revalidatePath('/settings/support');
  revalidatePath('/audit');
  if (metadataFailed) {
    return {
      error:
        'Support access was ended, but a staff sign-in record could not be cleared. The session is already closed.',
    };
  }
  redirect('/settings/support?access=revoked');
}
