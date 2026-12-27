import { describe, expect, it, vi } from 'vitest';

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({ unstable_rethrow: () => {} }));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: 'admin',
    roleId: 'admin-role',
  }),
}));
vi.mock('@/lib/auth/session', () => ({
  getAuthContext: async () => ({ user: { id: 'admin-1' } }),
}));
vi.mock('@/lib/tenant/resolveMembershipPermissions', () => ({
  resolveMembershipPermissions: async () => new Set(['team.manage_members']),
  assertPermission: () => {},
  permissionDeniedMessage: () => null,
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { id: 'm1', role: 'owner' }, error: null }),
          }),
        }),
      }),
    }),
  }),
}));

import { uploadTeamMemberAvatarAction } from './employeeMemberActions';

describe('owner avatar protection', () => {
  it('blocks an admin from changing an owner photo', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('target_user_id', 'owner-1');
    form.set('avatar', new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' }));
    const result = await uploadTeamMemberAvatarAction({}, form);
    expect(result.error).toMatch(/cannot update this member/i);
  });
});
