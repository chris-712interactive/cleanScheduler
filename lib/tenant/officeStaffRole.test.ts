import { describe, expect, it } from 'vitest';
import {
  canManageCustomerInvoices,
  defaultPermissionsForOfficeStaff,
  OFFICE_STAFF_PERMISSIONS,
} from '@/lib/tenant/permissionCatalog';
import { actorCanAssignRoleRecord } from '@/lib/tenant/employeePermissions';
import { canReplyToSupportThreads } from '@/lib/tenant/supportMessagingAccess';
import { BUILT_IN_ROLE_COMPARISON_ROWS } from '@/lib/tenant/builtInRoleComparison';
import { isOfficeSeatRole } from '@/lib/billing/teamSeats';

describe('office staff role', () => {
  it('grants day-to-day keys and withholds plan, team, settings, and reports', () => {
    const permissions = defaultPermissionsForOfficeStaff();
    for (const key of OFFICE_STAFF_PERMISSIONS) {
      expect(permissions.has(key)).toBe(true);
    }
    expect(permissions.has('billing.manage')).toBe(false);
    expect(permissions.has('team.invite')).toBe(false);
    expect(permissions.has('settings.view')).toBe(false);
    expect(permissions.has('reports.view')).toBe(false);
    expect(canManageCustomerInvoices(permissions)).toBe(true);
    expect(canReplyToSupportThreads(permissions)).toBe(true);
  });

  it('lets owners and admins assign the built-in office staff role', () => {
    const target = { baseRole: 'viewer' as const, isSystem: true, slug: 'office-staff' };
    expect(actorCanAssignRoleRecord('owner', target)).toBe(true);
    expect(actorCanAssignRoleRecord('admin', target)).toBe(true);
    expect(actorCanAssignRoleRecord('viewer', target)).toBe(false);
  });

  it('counts the viewer base role as an office seat', () => {
    expect(isOfficeSeatRole('viewer')).toBe(true);
  });

  it('compares the five built-in roles on the Team page rows', () => {
    expect(BUILT_IN_ROLE_COMPARISON_ROWS.map((row) => row.area)).toEqual([
      'Schedule',
      'Customers',
      'Quotes',
      'Invoices',
      'Messages',
      'Leads',
      'Plan and payments',
      'Team',
      'Settings',
    ]);
    expect(
      BUILT_IN_ROLE_COMPARISON_ROWS.find((row) => row.area === 'Plan and payments')?.values[
        'Office staff'
      ],
    ).toBe('No');
    expect(
      BUILT_IN_ROLE_COMPARISON_ROWS.find((row) => row.area === 'Invoices')?.values['Office staff'],
    ).toBe('Create, send, record payment');
  });
});
