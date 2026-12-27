import { describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  role: {
    id: 'owner-role',
    is_system: true,
    base_role: 'owner',
    slug: 'owner',
  },
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: 'admin',
    roleId: 'admin-role',
  }),
}));
vi.mock('@/lib/billing/tenantFeatureGate', () => ({
  assertTenantFeatureEnabled: async () => {},
}));
vi.mock('@/lib/tenant/resolveMembershipPermissions', () => ({
  resolveMembershipPermissions: async () => new Set(['team.manage_roles']),
  assertPermission: () => {},
  permissionDeniedMessage: () => null,
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: harness.role, error: null }),
          }),
        }),
      }),
    }),
  }),
}));

import { deleteTenantRoleAction, updateTenantRoleAction } from './actions';

describe('built-in owner role protection', () => {
  it('rejects editing the owner role', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('role_id', 'owner-role');
    form.set('name', 'Owner');
    form.append('permission_key', 'quotes.view');
    await expect(updateTenantRoleAction(form)).rejects.toThrow(/owner_protected/);
  });

  it('rejects deleting the owner role', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('role_id', 'owner-role');
    await expect(deleteTenantRoleAction(form)).rejects.toThrow(/protected/);
  });

  it('rejects creating a custom role with no permissions', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('name', 'Empty');
    form.set('base_role', 'admin');
    const { createTenantRoleAction } = await import('./actions');
    await expect(createTenantRoleAction(form)).rejects.toThrow(/permissions/);
  });
});
