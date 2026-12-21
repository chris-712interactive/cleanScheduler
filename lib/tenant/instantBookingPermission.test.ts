import { describe, expect, it } from 'vitest';
import { canChangeCustomerInstantBookingPermission } from '@/lib/tenant/instantBookingPermission';

describe('customer instant booking permission', () => {
  it('lets owners and admins change the flag', () => {
    expect(canChangeCustomerInstantBookingPermission('owner')).toBe(true);
    expect(canChangeCustomerInstantBookingPermission('admin')).toBe(true);
  });

  it('blocks cleaners, viewers, and a missing role', () => {
    expect(canChangeCustomerInstantBookingPermission('employee')).toBe(false);
    expect(canChangeCustomerInstantBookingPermission('viewer')).toBe(false);
    expect(canChangeCustomerInstantBookingPermission(null)).toBe(false);
  });
});
