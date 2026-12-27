import type { TenantRole } from '@/lib/auth/types';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';

export type VisitFieldStatus = 'scheduled' | 'completed' | 'cancelled';

export function isVisitAssignee(assigneeUserIds: string[], userId: string): boolean {
  return assigneeUserIds.includes(userId);
}

export function canManageScheduledVisit(
  role: TenantRole,
  permissions?: ReadonlySet<PermissionKey>,
): boolean {
  if (role === 'owner') return true;
  if (permissions) return permissions.has('schedule.manage');
  return role === 'admin';
}

export function canCheckInToVisit(params: {
  status: VisitFieldStatus;
  checkedInAt: string | null;
  actorUserId: string;
  assigneeUserIds: string[];
  actorRole: TenantRole;
  permissions?: ReadonlySet<PermissionKey>;
}): boolean {
  const { status, checkedInAt, actorUserId, assigneeUserIds, actorRole, permissions } = params;
  if (status !== 'scheduled' || checkedInAt) return false;
  if (canManageScheduledVisit(actorRole, permissions)) return true;
  return isVisitAssignee(assigneeUserIds, actorUserId);
}

export function canCompleteVisit(params: {
  status: VisitFieldStatus;
  checkedInAt: string | null;
  actorUserId: string;
  assigneeUserIds: string[];
  actorRole: TenantRole;
  permissions?: ReadonlySet<PermissionKey>;
}): boolean {
  const { status, checkedInAt, actorUserId, assigneeUserIds, actorRole, permissions } = params;
  if (status !== 'scheduled') return false;
  if (canManageScheduledVisit(actorRole, permissions)) return true;
  if (!isVisitAssignee(assigneeUserIds, actorUserId)) return false;
  return Boolean(checkedInAt);
}
