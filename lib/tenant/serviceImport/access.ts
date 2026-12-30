import type { TenantRole } from '@/lib/auth/types';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';

export function canImportTenantServices(
  role: TenantRole,
  permissions?: ReadonlySet<PermissionKey>,
): boolean {
  return canManageTeamInvitesAndRoles(role, permissions);
}
