import { describe, expect, it } from 'vitest';
import { pendingInviteRoleLabel } from '@/lib/tenant/pendingInviteRoleLabel';

describe('pendingInviteRoleLabel', () => {
  it('shows the custom role name when role_id matches', () => {
    expect(
      pendingInviteRoleLabel({
        invitedRole: 'viewer',
        roleId: 'role-1',
        roleNameById: new Map([['role-1', 'Office lead']]),
      }),
    ).toBe('Office lead');
  });

  it('falls back to the built-in label when role_id is missing', () => {
    expect(
      pendingInviteRoleLabel({
        invitedRole: 'viewer',
        roleId: null,
        roleNameById: new Map(),
      }),
    ).toBe('Viewer');
  });
});
