import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';

const harness = vi.hoisted(() => ({
  permissions: new Set<PermissionKey>(['customers.view']),
  auditLoaded: false,
}));

vi.mock('@/lib/portal', () => ({
  getPortalContext: async () => ({ tenantSlug: 'acme' }),
}));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: 'viewer',
    roleId: 'role-1',
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({}),
}));
vi.mock('@/lib/tenant/resolveMembershipPermissions', async () => {
  const actual = await vi.importActual('@/lib/tenant/resolveMembershipPermissions');
  return {
    ...(actual as object),
    resolveMembershipPermissions: async () => harness.permissions,
  };
});
vi.mock('@/lib/billing/entitlements', () => ({
  resolveTenantPlanTier: async () => 'business',
  isFeatureEnabled: () => true,
}));
vi.mock('@/lib/referrals/loadTenantReferralAudit', () => ({
  loadTenantReferralAudit: async () => {
    harness.auditLoaded = true;
    return { attributions: [], rewardEvents: [] };
  },
  referralAttributionCsvRows: () => [['status'], ['qualified']],
}));

import { GET } from './route';

describe('referrals export permission', () => {
  beforeEach(() => {
    harness.permissions = new Set<PermissionKey>(['customers.view']);
    harness.auditLoaded = false;
  });

  it('returns 403 and does not load referral data without customers.view', async () => {
    harness.permissions = new Set<PermissionKey>(['schedule.view']);
    const response = await GET();
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: 'You cannot view referrals.' });
    expect(harness.auditLoaded).toBe(false);
  });

  it('exports referral CSV when the member can view customers', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/csv');
    await expect(response.text()).resolves.toBe('status\nqualified');
    expect(harness.auditLoaded).toBe(true);
  });
});
