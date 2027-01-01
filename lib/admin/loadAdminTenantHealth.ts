import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { auditActionLabel, personDisplayName } from '@/lib/admin/auditLogDisplay';
import { supportAuditActionLabel } from '@/lib/auth/supportConsent';

type Admin = SupabaseClient<Database>;

export interface AdminTenantUserRow {
  userId: string;
  name: string;
  email: string | null;
  role: string;
  active: boolean;
  lastSignInAt: string | null;
}

export interface AdminTenantActivityRow {
  id: string;
  source: 'audit' | 'support';
  label: string;
  actorName: string;
  createdAt: string;
  detail: string | null;
}

function profileName(
  profile: {
    display_name: string | null;
    first_name: string | null;
    last_name: string | null;
  } | null,
): {
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
} {
  return {
    displayName: profile?.display_name ?? null,
    firstName: profile?.first_name ?? null,
    lastName: profile?.last_name ?? null,
  };
}

export const ADMIN_TENANT_USER_PAGE_SIZE = 25;

async function loadAuthUsers(
  admin: Admin,
  userIds: string[],
): Promise<Map<string, { email: string | null; lastSignInAt: string | null }>> {
  const map = new Map<string, { email: string | null; lastSignInAt: string | null }>();
  const needed = new Set(userIds);
  if (needed.size === 0) return map;

  let page = 1;
  const perPage = 200;
  while (needed.size > 0 && page <= 20) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) break;
    const users = data.users ?? [];
    for (const user of users) {
      if (!needed.has(user.id)) continue;
      map.set(user.id, {
        email: user.email?.trim() || null,
        lastSignInAt: user.last_sign_in_at ?? null,
      });
      needed.delete(user.id);
    }
    if (users.length < perPage) break;
    page += 1;
  }

  if (needed.size > 0) {
    await Promise.all(
      [...needed].map(async (id) => {
        const { data } = await admin.auth.admin.getUserById(id);
        map.set(id, {
          email: data.user?.email?.trim() || null,
          lastSignInAt: data.user?.last_sign_in_at ?? null,
        });
      }),
    );
  }
  return map;
}

export async function loadAdminTenantUsers(
  admin: Admin,
  tenantId: string,
  page = 1,
): Promise<{
  users: AdminTenantUserRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  error: string | null;
}> {
  const safePage = Math.max(1, Math.trunc(page) || 1);
  const from = (safePage - 1) * ADMIN_TENANT_USER_PAGE_SIZE;
  const to = from + ADMIN_TENANT_USER_PAGE_SIZE - 1;

  const {
    data: memberships,
    error,
    count,
  } = await admin
    .from('tenant_memberships')
    .select('user_id, role, is_active', { count: 'exact' })
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: true })
    .range(from, to);

  if (error) {
    return {
      users: [],
      totalCount: 0,
      page: safePage,
      pageSize: ADMIN_TENANT_USER_PAGE_SIZE,
      error: error.message,
    };
  }
  if (!memberships?.length) {
    return {
      users: [],
      totalCount: count ?? 0,
      page: safePage,
      pageSize: ADMIN_TENANT_USER_PAGE_SIZE,
      error: null,
    };
  }

  const userIds = [...new Set(memberships.map((row) => row.user_id))];
  const [{ data: profiles, error: profileError }, authUsers] = await Promise.all([
    admin
      .from('user_profiles')
      .select('user_id, display_name, first_name, last_name')
      .in('user_id', userIds),
    loadAuthUsers(admin, userIds),
  ]);
  if (profileError) {
    return {
      users: [],
      totalCount: count ?? 0,
      page: safePage,
      pageSize: ADMIN_TENANT_USER_PAGE_SIZE,
      error: profileError.message,
    };
  }
  const profileById = new Map((profiles ?? []).map((row) => [row.user_id, row]));

  return {
    error: null,
    totalCount: count ?? memberships.length,
    page: safePage,
    pageSize: ADMIN_TENANT_USER_PAGE_SIZE,
    users: memberships.map((row) => {
      const profile = profileById.get(row.user_id) ?? null;
      const authUser = authUsers.get(row.user_id);
      return {
        userId: row.user_id,
        name: personDisplayName({
          ...profileName(profile),
          email: authUser?.email,
          fallback: row.user_id,
        }),
        email: authUser?.email ?? null,
        role: row.role,
        active: row.is_active,
        lastSignInAt: authUser?.lastSignInAt ?? null,
      };
    }),
  };
}

export function mergeRecentTenantActivity(
  rows: AdminTenantActivityRow[],
  limit = 20,
): AdminTenantActivityRow[] {
  return [...rows]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, limit);
}

export async function loadAdminTenantRecentActivity(
  admin: Admin,
  tenantId: string,
): Promise<AdminTenantActivityRow[]> {
  const [{ data: audits }, { data: supportActions }] = await Promise.all([
    admin
      .from('audit_log_entries')
      .select('id, action, actor_user_id, created_at, payload')
      .eq('target_tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(20),
    admin
      .from('masquerade_session_actions')
      .select('id, action, actor_user_id, created_at, detail')
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  const actorIds = [
    ...new Set(
      [...(audits ?? []), ...(supportActions ?? [])]
        .map((row) => row.actor_user_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const { data: profiles } = actorIds.length
    ? await admin
        .from('user_profiles')
        .select('user_id, display_name, first_name, last_name')
        .in('user_id', actorIds)
    : { data: [] };
  const profileById = new Map((profiles ?? []).map((row) => [row.user_id, row]));

  const auditRows: AdminTenantActivityRow[] = (audits ?? []).map((row) => {
    const profile = row.actor_user_id ? (profileById.get(row.actor_user_id) ?? null) : null;
    return {
      id: `audit-${row.id}`,
      source: 'audit',
      label: auditActionLabel(row.action),
      actorName: personDisplayName({
        ...profileName(profile),
        fallback: row.actor_user_id,
      }),
      createdAt: row.created_at,
      detail: null,
    };
  });

  const supportRows: AdminTenantActivityRow[] = (supportActions ?? []).map((row) => {
    const profile = row.actor_user_id ? (profileById.get(row.actor_user_id) ?? null) : null;
    return {
      id: `support-${row.id}`,
      source: 'support',
      label: supportAuditActionLabel(row.action),
      actorName: personDisplayName({
        ...profileName(profile),
        fallback: row.actor_user_id,
      }),
      createdAt: row.created_at,
      detail: row.detail,
    };
  });

  return mergeRecentTenantActivity([...auditRows, ...supportRows], 20);
}
