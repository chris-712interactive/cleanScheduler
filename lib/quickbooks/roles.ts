import type { TenantRole } from '@/lib/auth/types';

/** Connect, disconnect, and the income item are owner-only. */
export function canConnectQuickBooks(role: TenantRole): boolean {
  return role === 'owner';
}

/**
 * Reconciliation is for owners and admins. The product calls admins managers.
 * Employees and viewers do not see sync rows.
 */
export function canReviewQuickBooksSync(role: TenantRole): boolean {
  return role === 'owner' || role === 'admin';
}
