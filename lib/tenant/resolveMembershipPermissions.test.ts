import { describe, expect, it } from 'vitest';
import { PERMISSION_KEYS } from '@/lib/tenant/permissionCatalog';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';

function adminWithRolePermissions(rows: { permission_key: string }[] | null, error = false) {
  return {
    from(table: string) {
      const api = {
        select() {
          return api;
        },
        eq() {
          return api;
        },
        maybeSingle: async () => {
          if (table === 'tenant_roles') return { data: { id: 'system-role' }, error: null };
          return { data: null, error: null };
        },
        then(onFulfilled: (value: unknown) => unknown) {
          if (table === 'tenant_role_permissions') {
            return Promise.resolve({
              data: error ? null : rows,
              error: error ? { message: 'boom' } : null,
            }).then(onFulfilled);
          }
          return Promise.resolve({ data: [], error: null }).then(onFulfilled);
        },
      };
      return api;
    },
  };
}

describe('resolveMembershipPermissions', () => {
  it('gives the owner every permission key', async () => {
    const permissions = await resolveMembershipPermissions(adminWithRolePermissions([]) as never, {
      tenantId: 't1',
      role: 'owner',
      roleId: 'owner-role',
    });
    expect([...permissions].sort()).toEqual([...PERMISSION_KEYS].sort());
  });

  it('keeps a zero-permission custom role empty instead of granting the base role', async () => {
    const permissions = await resolveMembershipPermissions(adminWithRolePermissions([]) as never, {
      tenantId: 't1',
      role: 'admin',
      roleId: 'custom-empty',
    });
    expect(permissions.size).toBe(0);
    expect(permissions.has('quotes.manage')).toBe(false);
  });
});
