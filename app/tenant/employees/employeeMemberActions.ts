'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import {
  actorCanAssignRoleRecord,
  canChangeMemberRole,
  canEditTeamMember,
  canToggleMemberActive,
} from '@/lib/tenant/employeePermissions';
import type { TenantRole } from '@/lib/auth/types';
import { resolveTenantPlanTier } from '@/lib/billing/entitlements';
import {
  assertCanAssignTeamSeat,
  countTeamSeatUsage,
  teamSeatGateErrorMessage,
} from '@/lib/billing/teamSeats';
import { assertFeatureEnabledForTier } from '@/lib/billing/tenantFeatureGate';
import { recordPlatformAuditEvent } from '@/lib/audit/recordPlatformAuditEvent';
import {
  assertPermission,
  permissionDeniedMessage,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import { syncTenantClaimsFromMemberships } from '@/lib/auth/syncTenantClaimsFromMemberships';
import { syncTenantClaimsAfterDeactivation } from '@/lib/auth/tenantClaimsAfterDeactivation';
import { assertActiveAdministratorRemains } from '@/lib/tenant/workspaceAdminGuards';
import { prepareEmployeeAvatar } from '@/lib/images/employeeAvatar';
import {
  AVATAR_FILE_EXTENSIONS,
  AVATAR_MAX_UPLOAD_BYTES,
  avatarObjectPath,
  siblingObjectPaths,
  uploadFailureMessage,
  versionedPublicUrl,
} from '@/lib/images/imageFiles';

type MemberRoleUpdate = Exclude<TenantRole, 'owner'>;

export interface MemberActionState {
  error?: string;
  success?: string;
  avatarUrl?: string;
}

async function assertTargetInTenant(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  targetUserId: string,
): Promise<boolean> {
  const { data } = await admin
    .from('tenant_memberships')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('user_id', targetUserId)
    .maybeSingle();
  return Boolean(data);
}

function revalidateMemberPaths(targetUserId: string) {
  revalidatePath('/employees');
  revalidatePath(`/employees/${targetUserId}`);
}

export async function updateTeamMemberDisplayNameAction(
  _prev: MemberActionState,
  formData: FormData,
): Promise<MemberActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const targetUserId = String(formData.get('target_user_id') ?? '').trim();
  const name = String(formData.get('display_name') ?? '').trim();
  if (!slug || !targetUserId) return { error: 'Missing fields.' };
  if (!name || name.length > 120) {
    return { error: 'Enter a display name (max 120 characters).' };
  }

  const membership = await requireTenantPortalAccess(slug, `/employees/${targetUserId}`);
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const admin = createAdminClient();
  const actorPermissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(actorPermissions, 'team.manage_members');
  } catch (error) {
    const message = permissionDeniedMessage(error);
    return { error: message ?? 'You cannot edit this member.' };
  }

  const { data: targetRow, error: tErr } = await admin
    .from('tenant_memberships')
    .select('role')
    .eq('tenant_id', membership.tenantId)
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (tErr || !targetRow) return { error: 'Member not found.' };

  if (
    !canEditTeamMember({
      actor: membership.role,
      actorUserId: auth.user.id,
      targetUserId,
      targetRole: targetRow.role as TenantRole,
    })
  ) {
    return { error: 'You cannot edit this member.' };
  }

  const { error } = await admin
    .from('user_profiles')
    .update({ display_name: name, updated_at: new Date().toISOString() })
    .eq('user_id', targetUserId);
  if (error) return { error: error.message };

  await admin.auth.admin.updateUserById(targetUserId, {
    user_metadata: { display_name: name },
  });

  revalidateMemberPaths(targetUserId);
  return { success: 'Display name saved.' };
}

export async function updateTenantMemberRoleAction(
  _prev: MemberActionState,
  formData: FormData,
): Promise<MemberActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const targetUserId = String(formData.get('target_user_id') ?? '').trim();
  const raw = String(formData.get('next_role') ?? '').trim();
  const nextRoleIdRaw = String(formData.get('next_role_id') ?? '').trim();
  const nextRole: MemberRoleUpdate | null =
    raw === 'admin' || raw === 'employee' || raw === 'viewer' ? raw : null;
  if (!slug || !targetUserId) {
    return { error: 'Missing fields.' };
  }
  if (!nextRole && !nextRoleIdRaw) {
    return { error: 'Invalid role.' };
  }

  const membership = await requireTenantPortalAccess(slug, '/employees');
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const admin = createAdminClient();
  const actorPermissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(actorPermissions, 'team.manage_members');
  } catch (error) {
    const message = permissionDeniedMessage(error);
    return { error: message ?? 'You cannot assign that role change.' };
  }

  const { data: targetRow, error: tErr } = await admin
    .from('tenant_memberships')
    .select('role')
    .eq('tenant_id', membership.tenantId)
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (tErr || !targetRow) {
    return { error: 'Member not found.' };
  }

  const targetCurrentRole = targetRow.role as TenantRole;
  let resolvedNextRole: MemberRoleUpdate | null = nextRole;
  const resolvedRoleId: string | null = nextRoleIdRaw || null;
  let assigningOfficeStaff = false;

  if (resolvedRoleId) {
    const { data: roleRow } = await admin
      .from('tenant_roles')
      .select('id, slug, base_role, is_system')
      .eq('id', resolvedRoleId)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();
    if (!roleRow || roleRow.base_role === 'owner' || roleRow.slug === 'owner') {
      return { error: 'Invalid role.' };
    }
    resolvedNextRole = roleRow.base_role as MemberRoleUpdate;
    assigningOfficeStaff = roleRow.is_system && roleRow.slug === 'office-staff';
    if (
      !actorCanAssignRoleRecord(membership.role, {
        baseRole: roleRow.base_role as TenantRole,
        isSystem: roleRow.is_system,
        slug: roleRow.slug,
      })
    ) {
      return { error: 'You cannot assign that role change.' };
    }
  }

  if (!resolvedNextRole) {
    return { error: 'Invalid role.' };
  }

  if (
    !canChangeMemberRole({
      actor: membership.role,
      actorUserId: auth.user.id,
      targetUserId,
      targetCurrentRole,
      nextRole: resolvedNextRole,
    })
  ) {
    return { error: 'You cannot assign that role change.' };
  }

  try {
    const tier = await resolveTenantPlanTier(admin, membership.tenantId);
    if (!assigningOfficeStaff && (resolvedNextRole === 'admin' || resolvedNextRole === 'viewer')) {
      assertFeatureEnabledForTier(tier, 'rolePermissions');
    }
    const usage = await countTeamSeatUsage(admin, membership.tenantId);
    assertCanAssignTeamSeat({
      plan: tier,
      role: resolvedNextRole,
      usage,
      replaceRole: targetCurrentRole,
    });
  } catch (error) {
    const message = teamSeatGateErrorMessage(error);
    if (message) return { error: message };
    throw error;
  }

  if (targetCurrentRole === 'owner') {
    const { count, error: cErr } = await admin
      .from('tenant_memberships')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', membership.tenantId)
      .eq('role', 'owner')
      .eq('is_active', true);
    if (cErr) return { error: cErr.message };
    if ((count ?? 0) < 2) {
      return {
        error:
          'There must be at least one active owner. Add another owner before changing this role.',
      };
    }
  }

  if (targetCurrentRole === 'admin' && resolvedNextRole !== 'admin') {
    const lastAdminError = await assertActiveAdministratorRemains(
      admin,
      membership.tenantId,
      targetUserId,
      targetCurrentRole,
    );
    if (lastAdminError) return { error: lastAdminError };
  }

  const { error: upErr } = await admin
    .from('tenant_memberships')
    .update({
      role: resolvedNextRole,
      role_id: resolvedRoleId,
      updated_at: new Date().toISOString(),
    })
    .eq('tenant_id', membership.tenantId)
    .eq('user_id', targetUserId);
  if (upErr) return { error: upErr.message };

  let nextAppRole: Awaited<ReturnType<typeof syncTenantClaimsFromMemberships>>;
  try {
    nextAppRole = await syncTenantClaimsFromMemberships(admin, {
      userId: targetUserId,
      preferredTenantId: membership.tenantId,
      preservePlatformRoleFromAuth: true,
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not update auth claims.' };
  }
  if (!nextAppRole) return { error: 'Could not update auth claims.' };

  const { error: profErr } = await admin
    .from('user_profiles')
    .update({ app_role: nextAppRole, updated_at: new Date().toISOString() })
    .eq('user_id', targetUserId);
  if (profErr) return { error: profErr.message };

  await recordPlatformAuditEvent(admin, {
    actorUserId: auth.user.id,
    action: 'member.role_changed',
    targetTenantId: membership.tenantId,
    payload: {
      target_user_id: targetUserId,
      previous_role: targetCurrentRole,
      next_role: resolvedNextRole,
      next_role_id: resolvedRoleId,
    },
  });

  revalidateMemberPaths(targetUserId);
  return { success: 'Role updated.' };
}

export async function setTenantMemberActiveAction(
  _prev: MemberActionState,
  formData: FormData,
): Promise<MemberActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const targetUserId = String(formData.get('target_user_id') ?? '').trim();
  const activeRaw = String(formData.get('is_active') ?? '').trim();
  const isActive = activeRaw === 'true';

  if (!slug || !targetUserId) {
    return { error: 'Missing fields.' };
  }

  const membership = await requireTenantPortalAccess(slug, '/employees');
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const admin = createAdminClient();
  const actorPermissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(actorPermissions, 'team.manage_members');
  } catch (error) {
    const message = permissionDeniedMessage(error);
    return { error: message ?? 'You cannot change activation for this member.' };
  }

  const { data: targetRow, error: tErr } = await admin
    .from('tenant_memberships')
    .select('role, is_active')
    .eq('tenant_id', membership.tenantId)
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (tErr || !targetRow) {
    return { error: 'Member not found.' };
  }

  if (
    !canToggleMemberActive({
      actor: membership.role,
      actorUserId: auth.user.id,
      targetUserId,
      targetRole: targetRow.role as TenantRole,
    })
  ) {
    return { error: 'You cannot change activation for this member.' };
  }

  if (isActive) {
    try {
      const tier = await resolveTenantPlanTier(admin, membership.tenantId);
      const usage = await countTeamSeatUsage(admin, membership.tenantId);
      assertCanAssignTeamSeat({
        plan: tier,
        role: targetRow.role as TenantRole,
        usage,
      });
    } catch (error) {
      const message = teamSeatGateErrorMessage(error);
      if (message) return { error: message };
      throw error;
    }
  }

  const targetRole = targetRow.role as TenantRole;

  if (!isActive && targetRole === 'owner') {
    const { count, error: cErr } = await admin
      .from('tenant_memberships')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', membership.tenantId)
      .eq('role', 'owner')
      .eq('is_active', true);
    if (cErr) return { error: cErr.message };
    if ((count ?? 0) < 2) {
      return { error: 'Cannot deactivate the only owner.' };
    }
  }

  if (!isActive) {
    const lastAdminError = await assertActiveAdministratorRemains(
      admin,
      membership.tenantId,
      targetUserId,
      targetRole,
    );
    if (lastAdminError) return { error: lastAdminError };
  }

  const { error: upErr } = await admin
    .from('tenant_memberships')
    .update({ is_active: isActive, updated_at: new Date().toISOString() })
    .eq('tenant_id', membership.tenantId)
    .eq('user_id', targetUserId);
  if (upErr) return { error: upErr.message };

  let claimSyncError: string | null = null;
  if (!isActive) {
    await admin.auth.admin.signOut(targetUserId, 'global');
    try {
      await syncTenantClaimsAfterDeactivation(admin, {
        userId: targetUserId,
        deactivatedTenantId: membership.tenantId,
      });
    } catch (error) {
      console.error(
        '[setTenantMemberActiveAction] tenant claims were not updated after deactivation',
        error instanceof Error ? error.message : 'unknown',
      );
      claimSyncError =
        'Member deactivated and signed out, but workspace claims could not be updated. They may still show the wrong workspace until this is retried.';
    }
  } else {
    try {
      await syncTenantClaimsFromMemberships(admin, {
        userId: targetUserId,
        preferredTenantId: membership.tenantId,
        preferTenantWhenCurrentInvalid: true,
        preservePlatformRoleFromAuth: true,
      });
    } catch {
      // Membership is already active; claim sync is best-effort.
    }
  }

  await recordPlatformAuditEvent(admin, {
    actorUserId: auth.user.id,
    action: isActive ? 'member.reactivated' : 'member.deactivated',
    targetTenantId: membership.tenantId,
    payload: {
      target_user_id: targetUserId,
      target_role: targetRow.role,
    },
  });

  revalidateMemberPaths(targetUserId);
  if (claimSyncError) return { error: claimSyncError };
  return { success: isActive ? 'Member reactivated.' : 'Member deactivated.' };
}

export async function uploadTeamMemberAvatarAction(
  _prev: MemberActionState,
  formData: FormData,
): Promise<MemberActionState> {
  try {
    const slug = String(formData.get('tenant_slug') ?? '')
      .trim()
      .toLowerCase();
    const targetUserId = String(formData.get('target_user_id') ?? '').trim();
    if (!slug || !targetUserId) {
      return { error: 'Missing fields.' };
    }

    const membership = await requireTenantPortalAccess(slug, '/employees');
    const auth = await getAuthContext();
    if (!auth) return { error: 'Not signed in.' };

    const admin = createAdminClient();
    const actorPermissions = await resolveMembershipPermissions(admin, membership);
    try {
      assertPermission(actorPermissions, 'team.manage_members');
    } catch (error) {
      unstable_rethrow(error);
      const message = permissionDeniedMessage(error);
      return { error: message ?? 'You cannot update this member’s photo.' };
    }

    if (!(await assertTargetInTenant(admin, membership.tenantId, targetUserId))) {
      return { error: 'Member not in this workspace.' };
    }

    const { data: targetRow } = await admin
      .from('tenant_memberships')
      .select('role')
      .eq('tenant_id', membership.tenantId)
      .eq('user_id', targetUserId)
      .maybeSingle();
    if (
      !targetRow ||
      !canEditTeamMember({
        actor: membership.role,
        actorUserId: auth.user.id,
        targetUserId,
        targetRole: targetRow.role as TenantRole,
      })
    ) {
      return { error: 'You cannot update this member’s photo.' };
    }

    const file = formData.get('avatar') as File | null;
    if (!file || typeof file === 'string' || file.size < 1) {
      return { error: 'Choose an image file.' };
    }
    if (file.size > AVATAR_MAX_UPLOAD_BYTES) {
      return { error: 'Image is too large to upload (max 10MB). Try a smaller file.' };
    }

    const prepared = await prepareEmployeeAvatar(Buffer.from(await file.arrayBuffer()));
    if (!prepared.ok) return { error: prepared.error };

    const path = avatarObjectPath(membership.tenantId, targetUserId, prepared.extension);
    const { error: upStorage } = await admin.storage
      .from('employee_avatars')
      .upload(path, prepared.buffer, {
        contentType: prepared.contentType,
        upsert: true,
        cacheControl: '0',
      });
    if (upStorage) return { error: upStorage.message };

    const { data: pub } = admin.storage.from('employee_avatars').getPublicUrl(path);
    const avatarUrl = versionedPublicUrl(pub.publicUrl, Date.now());

    const { error: pErr } = await admin
      .from('user_profiles')
      .update({ avatar_url: avatarUrl, updated_at: new Date().toISOString() })
      .eq('user_id', targetUserId);
    if (pErr) return { error: pErr.message };

    const stalePaths = siblingObjectPaths(
      (extension) => avatarObjectPath(membership.tenantId, targetUserId, extension),
      AVATAR_FILE_EXTENSIONS,
      path,
    );
    if (stalePaths.length > 0) {
      await admin.storage.from('employee_avatars').remove(stalePaths);
    }

    revalidateMemberPaths(targetUserId);
    revalidatePath('/settings');
    return { success: 'Photo updated.', avatarUrl };
  } catch (error) {
    unstable_rethrow(error);
    return { error: uploadFailureMessage(error) };
  }
}
