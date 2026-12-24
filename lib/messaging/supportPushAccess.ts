import type { AppRole, TenantRole } from '@/lib/auth/types';
import { isPlatformAdminRole } from '@/lib/auth/platformRoles';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';

export type SupportPushAudience = 'tenant_office' | 'platform_admin' | 'customer_portal';

export type SupportPushOperator =
  | { audience: 'tenant_office'; userId: string; tenantId: string }
  | { audience: 'platform_admin'; userId: string; tenantId: null }
  | { audience: 'customer_portal'; userId: string; tenantId: string | null };

/** Owners and admins opt in on the workspace host. Employees and viewers do not. */
export function isTenantOfficePushRole(role: TenantRole): boolean {
  return hasMinimumTenantRole(role, 'admin');
}

/**
 * Who may store a push subscription for this request.
 * Platform staff on a workspace host still need an owner or admin membership.
 * Sales is not a platform admin.
 */
export function supportPushOperatorFromContext(input: {
  portal: 'admin' | 'tenant' | 'customer' | 'marketing';
  userId: string;
  appRole: AppRole | null;
  tenantRole?: TenantRole | null;
  tenantId?: string | null;
  hasCustomerIdentity?: boolean;
}): SupportPushOperator | null {
  const userId = input.userId.trim();
  if (!userId) return null;

  if (input.portal === 'admin') {
    if (!isPlatformAdminRole(input.appRole)) return null;
    return { audience: 'platform_admin', userId, tenantId: null };
  }

  if (input.portal === 'customer') {
    if (!input.hasCustomerIdentity) return null;
    const tenantId = input.tenantId?.trim() || null;
    return { audience: 'customer_portal', userId, tenantId };
  }

  if (input.portal !== 'tenant') return null;
  const tenantId = input.tenantId?.trim() ?? '';
  if (!tenantId || !input.tenantRole || !isTenantOfficePushRole(input.tenantRole)) return null;
  return { audience: 'tenant_office', userId, tenantId };
}
