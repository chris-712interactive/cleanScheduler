import type { TenantRole } from '@/lib/auth/types';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';

export function canViewEmailCampaigns(
  role?: TenantRole,
  permissions?: ReadonlySet<PermissionKey>,
): boolean {
  if (!role || role === 'owner') return true;
  if (permissions) return permissions.has('campaigns.view') || permissions.has('campaigns.manage');
  return true;
}

export function canManageEmailCampaigns(
  role: TenantRole,
  permissions?: ReadonlySet<PermissionKey>,
): boolean {
  if (role === 'owner') return true;
  if (permissions) return permissions.has('campaigns.manage');
  return role === 'admin';
}
