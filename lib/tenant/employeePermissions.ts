import type { TenantRole } from '@/lib/auth/types';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';

export function canManageTeamInvitesAndRoles(
  role: TenantRole,
  permissions?: ReadonlySet<PermissionKey>,
): boolean {
  if (role === 'owner') return true;
  if (permissions) {
    return (
      permissions.has('team.invite') ||
      permissions.has('team.manage_roles') ||
      permissions.has('team.manage_members')
    );
  }
  return role === 'admin';
}

/** Roles an inviter may assign when creating an employee invite. */
export function allowedInviteRolesForActor(actor: TenantRole): TenantRole[] {
  if (actor === 'owner') return ['admin', 'employee', 'viewer'];
  if (actor === 'admin') return ['employee', 'viewer'];
  return [];
}

/** Built-in Office staff uses the viewer seat, and every plan may assign it. */
export function isOfficeStaffRoleSlug(slug: string): boolean {
  return slug === 'office-staff';
}

/** Custom roles follow the same base-role grant rules as built-in invites. */
export function actorCanAssignRoleRecord(
  actor: TenantRole,
  target: { baseRole: TenantRole; isSystem: boolean; slug: string },
): boolean {
  if (target.baseRole === 'owner' || target.slug === 'owner') return false;
  if (isOfficeStaffRoleSlug(target.slug) && target.isSystem) {
    return actor === 'owner' || actor === 'admin';
  }
  if (target.isSystem) {
    return actorCanAssignRole(actor, target.baseRole);
  }
  return allowedInviteRolesForActor(actor).includes(target.baseRole);
}

export function parseTenantRoleForInvite(raw: string): TenantRole | null {
  const v = raw.trim() as TenantRole;
  if (v === 'admin' || v === 'employee' || v === 'viewer') return v;
  return null;
}

export function actorCanAssignRole(actor: TenantRole, targetRole: TenantRole): boolean {
  return allowedInviteRolesForActor(actor).includes(targetRole);
}

/**
 * Whether `actor` may change `targetUserId`'s membership role to `nextRole`.
 * `targetCurrentRole` is the member's role today; `actorUserId` / `targetUserId` for self-promotion rules.
 */
export function canChangeMemberRole(params: {
  actor: TenantRole;
  actorUserId: string;
  targetUserId: string;
  targetCurrentRole: TenantRole;
  nextRole: Exclude<TenantRole, 'owner'>;
}): boolean {
  const { actor, actorUserId, targetUserId, targetCurrentRole, nextRole } = params;
  if (!canManageTeamInvitesAndRoles(actor)) return false;
  if (targetCurrentRole === 'owner' && actorUserId !== targetUserId) return false;
  if (actorUserId === targetUserId && targetCurrentRole === 'owner') {
    return false;
  }
  if (targetCurrentRole === 'owner' && actor !== 'owner') return false;
  if (actor === 'admin') {
    if (targetCurrentRole === 'admin' || targetCurrentRole === 'owner') return false;
    if (nextRole === 'admin') return false;
    return nextRole === 'employee' || nextRole === 'viewer';
  }
  if (actor === 'owner') {
    return nextRole === 'admin' || nextRole === 'employee' || nextRole === 'viewer';
  }
  return false;
}

export function canToggleMemberActive(params: {
  actor: TenantRole;
  actorUserId: string;
  targetUserId: string;
  targetRole: TenantRole;
}): boolean {
  const { actor, actorUserId, targetUserId, targetRole } = params;
  if (!canManageTeamInvitesAndRoles(actor)) return false;
  if (actorUserId === targetUserId) return false;
  if (targetRole === 'owner') return actor === 'owner';
  if (targetRole === 'admin') return actor === 'owner';
  return true;
}

/** Whether the actor may open the per-member edit screen for `targetUserId`. */
export function canEditTeamMember(params: {
  actor: TenantRole;
  actorUserId: string;
  targetUserId: string;
  targetRole: TenantRole;
}): boolean {
  const { actor, actorUserId, targetUserId, targetRole } = params;
  if (!canManageTeamInvitesAndRoles(actor)) return false;
  if (actorUserId === targetUserId) return false;
  if (targetRole === 'owner') return false;
  if (actor === 'admin' && targetRole === 'admin') return false;
  return true;
}

/** Roles that can appear on the schedule as assignable crew (including the signed-in owner). */
export function canBeScheduledAsCrew(role: TenantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'employee';
}

/**
 * Office crew settings: experience, daily caps, skills, places, and teammate pairing.
 * Field employees can read skills and places. They cannot see or change pairing.
 */
export function canSetCrewSchedulingLimits(role: TenantRole): boolean {
  return role === 'owner' || role === 'admin';
}

/** Edit work availability for scheduling — self-service or via team management. */
export function canEditMemberAvailability(params: {
  actor: TenantRole;
  actorUserId: string;
  targetUserId: string;
  targetRole: TenantRole;
}): boolean {
  if (params.actorUserId === params.targetUserId && canBeScheduledAsCrew(params.targetRole)) {
    return true;
  }
  return canEditTeamMember(params);
}

export function roleOptionsForMemberEditor(
  actor: TenantRole,
): { value: Exclude<TenantRole, 'owner'>; label: string }[] {
  if (actor === 'owner') {
    return [
      { value: 'admin', label: 'Admin' },
      { value: 'employee', label: 'Field employee' },
      { value: 'viewer', label: 'Viewer' },
    ];
  }
  if (actor === 'admin') {
    return [
      { value: 'employee', label: 'Field employee' },
      { value: 'viewer', label: 'Viewer' },
    ];
  }
  return [];
}
