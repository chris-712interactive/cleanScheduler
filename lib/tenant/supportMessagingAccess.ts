import type { TenantRole } from '@/lib/auth/types';
import type { TenantMembership } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import {
  defaultPermissionsForSystemRole,
  type PermissionKey,
} from '@/lib/tenant/permissionCatalog';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';

export function canReplyToSupportThreads(
  roleOrPermissions: TenantRole | ReadonlySet<PermissionKey>,
): boolean {
  if (typeof roleOrPermissions === 'string') {
    return defaultPermissionsForSystemRole(roleOrPermissions).has('messages.reply');
  }
  return hasPermission(roleOrPermissions, 'messages.reply');
}

/** Reply, close, and reopen follow messages.reply, including viewer-based office roles. */
export async function membershipCanReplyToSupportThreads(
  membership: Pick<TenantMembership, 'tenantId' | 'role' | 'roleId'>,
): Promise<boolean> {
  if (membership.role === 'owner') return true;
  const permissions = await resolveMembershipPermissions(createAdminClient(), membership);
  return canReplyToSupportThreads(permissions);
}
