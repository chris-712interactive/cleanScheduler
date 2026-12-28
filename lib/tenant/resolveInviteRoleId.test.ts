import { describe, expect, it } from 'vitest';
import { resolveAcceptedInviteRoleId } from '@/lib/tenant/resolveInviteRoleId';

function adminWithRole(role: Record<string, unknown> | null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: role, error: null }),
        }),
      }),
    }),
  };
}

describe('resolveAcceptedInviteRoleId', () => {
  it('accepts a custom role that belongs to the invite tenant', async () => {
    const result = await resolveAcceptedInviteRoleId(
      adminWithRole({
        id: 'role-1',
        tenant_id: 'tenant-1',
        slug: 'office-lead',
        base_role: 'viewer',
      }) as never,
      { tenant_id: 'tenant-1', role_id: 'role-1' },
    );
    expect(result).toEqual({ ok: true, roleId: 'role-1' });
  });

  it('rejects a role from another workspace', async () => {
    const result = await resolveAcceptedInviteRoleId(
      adminWithRole({
        id: 'role-1',
        tenant_id: 'tenant-2',
        slug: 'office-lead',
        base_role: 'viewer',
      }) as never,
      { tenant_id: 'tenant-1', role_id: 'role-1' },
    );
    expect(result.ok).toBe(false);
  });

  it('rejects the built-in Owner role', async () => {
    const result = await resolveAcceptedInviteRoleId(
      adminWithRole({
        id: 'role-owner',
        tenant_id: 'tenant-1',
        slug: 'owner',
        base_role: 'owner',
      }) as never,
      { tenant_id: 'tenant-1', role_id: 'role-owner' },
    );
    expect(result.ok).toBe(false);
  });
});
