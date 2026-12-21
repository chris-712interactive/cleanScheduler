import type { TenantRole } from '@/lib/auth/types';

/** Only workspace owners and admins may change a customer's hybrid instant-booking flag. */
export function canChangeCustomerInstantBookingPermission(role: TenantRole | null): boolean {
  return role === 'owner' || role === 'admin';
}
