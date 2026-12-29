import type { TenantRole } from '@/lib/auth/types';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';
import { hasPermission } from '@/lib/tenant/resolveMembershipPermissions';

export function canImportTenantSchedule(
  role: TenantRole,
  permissions: ReadonlySet<PermissionKey>,
): boolean {
  return (
    hasMinimumTenantRole(role, 'admin') &&
    hasPermission(permissions, 'schedule.manage') &&
    hasPermission(permissions, 'customers.manage')
  );
}
