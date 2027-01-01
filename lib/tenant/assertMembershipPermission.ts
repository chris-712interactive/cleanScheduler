import type { TenantMembership } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';
import {
  hasPermission,
  permissionDeniedMessage,
  resolveMembershipPermissions,
  PermissionDeniedError,
} from '@/lib/tenant/resolveMembershipPermissions';

/** Owner always has every key. Other roles use the resolved permission set. */
export async function membershipHasPermission(
  membership: Pick<TenantMembership, 'tenantId' | 'role' | 'roleId'>,
  key: PermissionKey,
): Promise<boolean> {
  if (membership.role === 'owner') return true;
  const permissions = await resolveMembershipPermissions(createAdminClient(), membership);
  return hasPermission(permissions, key);
}

export async function membershipHasAnyPermission(
  membership: Pick<TenantMembership, 'tenantId' | 'role' | 'roleId'>,
  keys: readonly PermissionKey[],
): Promise<boolean> {
  if (membership.role === 'owner') return true;
  const permissions = await resolveMembershipPermissions(createAdminClient(), membership);
  return keys.some((key) => hasPermission(permissions, key));
}

/** Returns a denial message, or null when the membership may proceed. */
export async function denyUnlessMembershipPermission(
  membership: Pick<TenantMembership, 'tenantId' | 'role' | 'roleId'>,
  key: PermissionKey,
): Promise<string | null> {
  if (await membershipHasPermission(membership, key)) return null;
  return permissionDeniedMessage(new PermissionDeniedError(key));
}

/** Invoice create, send, and record-payment. billing.manage still includes those writes. */
export async function denyUnlessCustomerInvoiceManage(
  membership: Pick<TenantMembership, 'tenantId' | 'role' | 'roleId'>,
): Promise<string | null> {
  if (await membershipHasAnyPermission(membership, ['invoices.manage', 'billing.manage'])) {
    return null;
  }
  return permissionDeniedMessage(new PermissionDeniedError('invoices.manage'));
}
