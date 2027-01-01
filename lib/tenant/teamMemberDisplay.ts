import type { TenantRole } from '@/lib/auth/types';

/** Short role label for the team table Role column. */
export function teamRoleLabel(role: TenantRole): string {
  if (role === 'owner') return 'Owner';
  if (role === 'admin') return 'Admin';
  if (role === 'employee') return 'Field employee';
  if (role === 'viewer') return 'Viewer';
  return role;
}

export function teamMemberStatusLabel(isActive: boolean): string {
  return isActive ? 'Active' : 'Inactive';
}

export function teamRoleLabelFromAssignment(input: {
  role: TenantRole;
  roleName?: string | null;
  roleSlug?: string | null;
}): string {
  const slug = input.roleSlug?.trim();
  const name = input.roleName?.trim();
  if (slug === 'office-staff') return name || 'Office staff';
  if (name && slug && slug !== input.role) return name;
  return teamRoleLabel(input.role);
}
