import type { TenantRole } from '@/lib/auth/types';
import { teamRoleLabel } from '@/lib/tenant/teamMemberDisplay';

export function pendingInviteRoleLabel(input: {
  invitedRole: TenantRole;
  roleId: string | null | undefined;
  roleNameById: ReadonlyMap<string, string>;
}): string {
  const roleId = input.roleId?.trim();
  if (roleId) {
    const customName = input.roleNameById.get(roleId)?.trim();
    if (customName) return customName;
  }
  return teamRoleLabel(input.invitedRole);
}
