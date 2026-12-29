import type { TenantRole } from '@/lib/auth/types';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';
import { hasPermission } from '@/lib/tenant/resolveMembershipPermissions';

export function canImportTenantEmployees(
  role: TenantRole,
  permissions: ReadonlySet<PermissionKey>,
): boolean {
  return hasMinimumTenantRole(role, 'admin') && hasPermission(permissions, 'team.invite');
}

export function canAssignImportedVisits(
  role: TenantRole,
  permissions: ReadonlySet<PermissionKey>,
): boolean {
  return (
    canImportTenantEmployees(role, permissions) && hasPermission(permissions, 'schedule.manage')
  );
}
