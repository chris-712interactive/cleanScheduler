import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  auditActionLabel,
  personDisplayName,
  workspaceDisplayName,
} from '@/lib/admin/auditLogDisplay';

type Admin = SupabaseClient<Database>;

export interface AdminAuditWorkspaceOption {
  id: string;
  slug: string;
  name: string;
}

export interface AdminAuditLogRow {
  id: string;
  actionLabel: string;
  actorName: string;
  workspaceName: string;
  workspaceSlug: string | null;
  createdAt: string;
  sessionId: string | null;
  payload: unknown;
}

export const AUDIT_WORKSPACE_DROPDOWN_LIMIT = 200;

export async function loadAdminAuditWorkspaces(
  admin: Admin,
): Promise<{ workspaces: AdminAuditWorkspaceOption[]; error: string | null; truncated: boolean }> {
  const { data, error } = await admin
    .from('tenants')
    .select('id, slug, name')
    .order('name', { ascending: true })
    .limit(AUDIT_WORKSPACE_DROPDOWN_LIMIT + 1);
  if (error) return { workspaces: [], error: error.message, truncated: false };
  const rows = data ?? [];
  return {
    workspaces: rows.slice(0, AUDIT_WORKSPACE_DROPDOWN_LIMIT),
    error: null,
    truncated: rows.length > AUDIT_WORKSPACE_DROPDOWN_LIMIT,
  };
}

export async function loadAdminAuditLog(
  admin: Admin,
  workspaceId: string | null,
): Promise<{ rows: AdminAuditLogRow[]; error: string | null }> {
  let query = admin
    .from('audit_log_entries')
    .select(
      'id, action, actor_user_id, target_tenant_id, masquerade_session_id, payload, created_at',
    )
    .order('created_at', { ascending: false })
    .limit(200);

  if (workspaceId) {
    query = query.eq('target_tenant_id', workspaceId);
  }

  const { data: rows, error } = await query;
  if (error) return { rows: [], error: error.message };

  const actorIds = [
    ...new Set(
      (rows ?? []).map((row) => row.actor_user_id).filter((id): id is string => Boolean(id)),
    ),
  ];
  const tenantIds = [
    ...new Set(
      (rows ?? []).map((row) => row.target_tenant_id).filter((id): id is string => Boolean(id)),
    ),
  ];

  const [{ data: profiles }, { data: tenants }] = await Promise.all([
    actorIds.length
      ? admin
          .from('user_profiles')
          .select('user_id, display_name, first_name, last_name')
          .in('user_id', actorIds)
      : Promise.resolve({ data: [] }),
    tenantIds.length
      ? admin.from('tenants').select('id, name, slug').in('id', tenantIds)
      : Promise.resolve({ data: [] }),
  ]);

  const profileById = new Map((profiles ?? []).map((row) => [row.user_id, row]));
  const tenantById = new Map((tenants ?? []).map((row) => [row.id, row]));

  return {
    error: null,
    rows: (rows ?? []).map((row) => {
      const profile = row.actor_user_id ? (profileById.get(row.actor_user_id) ?? null) : null;
      const tenant = row.target_tenant_id ? (tenantById.get(row.target_tenant_id) ?? null) : null;
      return {
        id: row.id,
        actionLabel: auditActionLabel(row.action),
        actorName: personDisplayName({
          displayName: profile?.display_name,
          firstName: profile?.first_name,
          lastName: profile?.last_name,
          fallback: row.actor_user_id,
        }),
        workspaceName: workspaceDisplayName({
          name: tenant?.name,
          slug: tenant?.slug,
          fallback: row.target_tenant_id,
        }),
        workspaceSlug: tenant?.slug ?? null,
        createdAt: row.created_at,
        sessionId: row.masquerade_session_id,
        payload: row.payload,
      };
    }),
  };
}
