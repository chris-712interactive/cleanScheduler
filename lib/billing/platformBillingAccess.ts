import type { TenantRole } from '@/lib/auth/types';
import { hasPermission } from '@/lib/tenant/resolveMembershipPermissions';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';

/** Owners and admins, or a custom role with billing.manage, may change the platform subscription. */
export function canManagePlatformBilling(input: {
  role: TenantRole;
  permissions: ReadonlySet<PermissionKey>;
}): boolean {
  if (input.role === 'owner' || input.role === 'admin') return true;
  return hasPermission(input.permissions, 'billing.manage');
}

export const PLATFORM_BILLING_PORTAL_DENIED =
  'Only an owner, admin, or someone who can manage billing can open the billing portal.';
