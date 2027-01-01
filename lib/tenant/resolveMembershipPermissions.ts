import type { SupabaseClient } from '@supabase/supabase-js';
import type { TenantMembership } from '@/lib/auth/tenantAccess';
import {
  defaultPermissionsForOfficeStaff,
  defaultPermissionsForSystemRole,
  isPermissionKey,
  OFFICE_STAFF_ROLE_SLUG,
  PERMISSION_KEYS,
  type PermissionKey,
} from '@/lib/tenant/permissionCatalog';
import type { Database } from '@/lib/supabase/database.types';

export class PermissionDeniedError extends Error {
  readonly permission: PermissionKey;

  constructor(permission: PermissionKey) {
    super(`You do not have permission to perform this action (${permission}).`);
    this.name = 'PermissionDeniedError';
    this.permission = permission;
  }
}

export function hasPermission(
  permissions: ReadonlySet<PermissionKey>,
  key: PermissionKey,
): boolean {
  return permissions.has(key);
}

export function assertPermission(
  permissions: ReadonlySet<PermissionKey>,
  key: PermissionKey,
): void {
  if (!hasPermission(permissions, key)) {
    throw new PermissionDeniedError(key);
  }
}

export function permissionDeniedMessage(error: unknown): string | null {
  if (error instanceof PermissionDeniedError) {
    return error.message;
  }
  return null;
}

export async function resolveMembershipPermissions(
  admin: SupabaseClient<Database>,
  membership: Pick<TenantMembership, 'tenantId' | 'role' | 'roleId'>,
): Promise<Set<PermissionKey>> {
  // Owner stays full-access even if someone stripped the built-in Owner role.
  if (membership.role === 'owner') {
    return new Set(PERMISSION_KEYS);
  }

  if (membership.roleId) {
    const { data: permissionRows, error } = await admin
      .from('tenant_role_permissions')
      .select('permission_key')
      .eq('role_id', membership.roleId);

    // A successful read is authoritative, including an empty grant list.
    // Falling back to the base role would turn a zero-permission custom role
    // into every permission on that base role (owner/admin = all keys).
    if (!error && permissionRows) {
      return permissionKeysFromRows(permissionRows);
    }

    const { data: assignedRole } = await admin
      .from('tenant_roles')
      .select('slug')
      .eq('id', membership.roleId)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();
    if (assignedRole?.slug === OFFICE_STAFF_ROLE_SLUG) {
      return defaultPermissionsForOfficeStaff();
    }
  }

  const { data: systemRole, error: roleError } = await admin
    .from('tenant_roles')
    .select('id')
    .eq('tenant_id', membership.tenantId)
    .eq('is_system', true)
    .eq('slug', membership.role)
    .maybeSingle();

  if (!roleError && systemRole?.id) {
    const { data: permissionRows, error } = await admin
      .from('tenant_role_permissions')
      .select('permission_key')
      .eq('role_id', systemRole.id);

    if (!error && permissionRows) {
      return permissionKeysFromRows(permissionRows);
    }
  }

  return new Set(defaultPermissionsForSystemRole(membership.role));
}

function permissionKeysFromRows(rows: { permission_key: string }[]): Set<PermissionKey> {
  const keys = new Set<PermissionKey>();
  for (const row of rows) {
    if (isPermissionKey(row.permission_key)) {
      keys.add(row.permission_key);
    }
  }
  return keys;
}
