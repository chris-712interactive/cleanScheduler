import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SYSTEM_ROLE_PERMISSIONS } from '@/lib/tenant/permissionCatalog';

const harness = vi.hoisted(() => ({
  role: 'viewer' as 'owner' | 'admin' | 'employee' | 'viewer',
  permissions: new Set<string>(['quotes.view', 'customers.view', 'schedule.view', 'settings.view']),
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
  unstable_rethrow: () => {},
}));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: harness.role,
    roleId: 'role-1',
  }),
}));
vi.mock('@/lib/auth/session', () => ({
  getAuthContext: async () => ({ user: { id: 'user-1', email: 'viewer@example.test' } }),
}));
vi.mock('@/lib/auth/portalAccess', () => ({
  requirePortalAccess: async () => ({ user: { id: 'user-1' } }),
}));
vi.mock('@/lib/portal', () => ({
  getPortalContext: async () => ({ tenantSlug: 'acme' }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
  }),
  createTenantPortalDbClient: () => ({ from: () => ({}) }),
}));
vi.mock('@/lib/tenant/resolveMembershipPermissions', async () => {
  const actual = await vi.importActual('@/lib/tenant/resolveMembershipPermissions');
  return {
    ...(actual as object),
    resolveMembershipPermissions: async () => harness.permissions,
  };
});

import { createTenantCustomer } from '@/app/tenant/customers/actions';
import { createTenantQuote } from '@/app/tenant/quotes/actions';
import { createScheduledVisit } from '@/app/tenant/schedule/actions';
import { createServicePlanAction } from '@/app/tenant/billing/service-plans/actions';
import { updateTenantOperationalSettings } from '@/app/tenant/settings/actions';
import { denyUnlessMembershipPermission } from '@/lib/tenant/assertMembershipPermission';

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

describe('viewer write denial', () => {
  beforeEach(() => {
    harness.role = 'viewer';
    harness.permissions = new Set(DEFAULT_SYSTEM_ROLE_PERMISSIONS.viewer);
  });

  it('blocks customer create', async () => {
    const result = await createTenantCustomer({}, form({ tenant_slug: 'acme', first_name: 'Pat' }));
    expect(result.error).toMatch(/customers\.manage/);
  });

  it('blocks quote create', async () => {
    const result = await createTenantQuote(
      {},
      form({
        tenant_slug: 'acme',
        title: 'Weekly',
        create_idempotency_key: '44444444-4444-4444-8444-444444444444',
      }),
    );
    expect(result.error).toMatch(/quotes\.manage/);
  });

  it('blocks visit create', async () => {
    const result = await createScheduledVisit(
      {},
      form({
        tenant_slug: 'acme',
        customer_id: 'cust-1',
        starts_at: '2026-12-28T09:00',
        ends_at: '2026-12-28T11:00',
      }),
    );
    expect(result.error).toMatch(/schedule\.manage/);
  });

  it('blocks service plan create', async () => {
    await expect(
      createServicePlanAction(
        form({
          name: 'Monthly',
          amount_dollars: '100',
          billing_interval: 'month',
          service_cadence: 'weekly',
          included_cleans: '4',
        }),
      ),
    ).rejects.toThrow(/billing\.manage/);
  });

  it('blocks operational settings writes', async () => {
    const result = await updateTenantOperationalSettings({}, form({ tenant_slug: 'acme' }));
    expect(result.error).toMatch(/settings\.operations/);
  });

  it('lets an owner pass the same permission helper', async () => {
    harness.role = 'owner';
    harness.permissions = new Set();
    await expect(
      denyUnlessMembershipPermission(
        { tenantId: 'tenant-1', role: 'owner', roleId: 'role-1' },
        'customers.manage',
      ),
    ).resolves.toBeNull();
  });
});
