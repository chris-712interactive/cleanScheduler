import type { TenantRole } from '@/lib/auth/types';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';
import { hasPermission } from '@/lib/tenant/resolveMembershipPermissions';

export function canImportTenantQuotes(
  role: TenantRole,
  permissions: ReadonlySet<PermissionKey>,
): boolean {
  return (
    hasMinimumTenantRole(role, 'admin') &&
    hasPermission(permissions, 'quotes.manage') &&
    hasPermission(permissions, 'customers.manage')
  );
}

export function canImportTenantInvoices(
  role: TenantRole,
  permissions: ReadonlySet<PermissionKey>,
): boolean {
  return (
    hasMinimumTenantRole(role, 'admin') &&
    hasPermission(permissions, 'billing.manage') &&
    hasPermission(permissions, 'customers.manage')
  );
}
