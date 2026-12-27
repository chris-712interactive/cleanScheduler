import { describe, expect, it } from 'vitest';
import {
  actorCanAssignRoleRecord,
  canManageTeamInvitesAndRoles,
} from '@/lib/tenant/employeePermissions';
import { canManageScheduledVisit } from '@/lib/schedule/visitFieldWork';
import { canManageEmailCampaigns } from '@/lib/tenant/campaignPermissions';
import { canExportReports } from '@/lib/tenant/reportPermissions';
import { canManagePlatformBilling } from '@/lib/billing/platformBillingAccess';

describe('custom role permission keys', () => {
  it('lets a custom role with team.invite manage invites even when the base role is viewer', () => {
    expect(canManageTeamInvitesAndRoles('viewer', new Set(['team.invite']))).toBe(true);
    expect(canManageTeamInvitesAndRoles('viewer', new Set(['team.view']))).toBe(false);
  });

  it('uses schedule.manage instead of the admin base role', () => {
    expect(canManageScheduledVisit('admin', new Set(['schedule.view']))).toBe(false);
    expect(canManageScheduledVisit('viewer', new Set(['schedule.manage']))).toBe(true);
    expect(canManageScheduledVisit('owner', new Set())).toBe(true);
  });

  it('uses campaign, report, and billing keys for custom roles', () => {
    expect(canManageEmailCampaigns('admin', new Set(['campaigns.view']))).toBe(false);
    expect(canExportReports('admin', new Set(['reports.view']))).toBe(false);
    expect(
      canManagePlatformBilling({ role: 'admin', permissions: new Set(['billing.view']) }),
    ).toBe(false);
    expect(
      canManagePlatformBilling({ role: 'viewer', permissions: new Set(['billing.manage']) }),
    ).toBe(true);
  });

  it('keeps admin invite limits for custom admin-base roles', () => {
    expect(
      actorCanAssignRoleRecord('admin', { baseRole: 'admin', isSystem: true, slug: 'admin' }),
    ).toBe(false);
    expect(
      actorCanAssignRoleRecord('owner', {
        baseRole: 'viewer',
        isSystem: false,
        slug: 'office-lead',
      }),
    ).toBe(true);
    expect(
      actorCanAssignRoleRecord('admin', {
        baseRole: 'admin',
        isSystem: false,
        slug: 'office-lead',
      }),
    ).toBe(false);
  });
});
