import type { TenantRole } from '@/lib/auth/types';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';

export function canExportReports(
  role: TenantRole,
  permissions?: ReadonlySet<PermissionKey>,
): boolean {
  if (role === 'owner') return true;
  if (permissions) return permissions.has('reports.export');
  return role === 'admin';
}

export function canViewReports(
  role: TenantRole,
  permissions?: ReadonlySet<PermissionKey>,
): boolean {
  if (role === 'owner') return true;
  if (permissions) return permissions.has('reports.view') || permissions.has('reports.export');
  return role === 'admin';
}
