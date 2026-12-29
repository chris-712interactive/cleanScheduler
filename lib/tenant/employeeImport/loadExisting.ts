import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingEmployeeImportSchema } from '@/lib/tenant/employeeImport/schema';
import type {
  ExistingEmployeeInvite,
  ExistingEmployeeMember,
  ExistingImportedEmployee,
} from '@/lib/tenant/employeeImport/matchExisting';

type Admin = SupabaseClient<Database>;
const PAGE_SIZE = 1000;
const AUTH_PAGE_SIZE = 200;
const AUTH_MAX_PAGES = 50;

async function loadPagedById<T extends { id: string }>(
  fetchPage: (
    afterId: string | null,
  ) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let afterId: string | null = null;
  for (;;) {
    const { data, error } = await fetchPage(afterId);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0) break;
    afterId = page[page.length - 1]!.id;
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

async function loadAuthEmails(
  admin: Admin,
  userIds: Set<string>,
): Promise<Map<string, string | null>> {
  const emails = new Map<string, string | null>();
  if (userIds.size === 0) return emails;
  for (let page = 1; page <= AUTH_MAX_PAGES; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: AUTH_PAGE_SIZE });
    if (error) throw new Error(error.message);
    const users = data?.users ?? [];
    for (const user of users) {
      if (!userIds.has(user.id)) continue;
      emails.set(user.id, user.email?.trim().toLowerCase() ?? null);
    }
    if (emails.size >= userIds.size || users.length < AUTH_PAGE_SIZE) break;
  }
  return emails;
}

export async function loadEmployeeImportDirectory(
  admin: Admin,
  tenantId: string,
): Promise<{
  members: ExistingEmployeeMember[];
  invites: ExistingEmployeeInvite[];
  roster: ExistingImportedEmployee[];
  schemaReady: boolean;
}> {
  const memberships = await loadPagedById<{
    id: string;
    user_id: string;
    role: string;
    is_active: boolean;
  }>((afterId) => {
    let query = admin
      .from('tenant_memberships')
      .select('id, user_id, role, is_active')
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });

  const userIds = [...new Set(memberships.map((row) => row.user_id))];
  const profiles = new Map<string, string | null>();
  for (let index = 0; index < userIds.length; index += 100) {
    const chunk = userIds.slice(index, index + 100);
    const { data } = await admin
      .from('user_profiles')
      .select('user_id, display_name')
      .in('user_id', chunk);
    for (const row of data ?? []) {
      profiles.set(row.user_id, row.display_name);
    }
  }

  const emails = await loadAuthEmails(admin, new Set(userIds));
  const members: ExistingEmployeeMember[] = memberships.map((row) => ({
    userId: row.user_id,
    membershipId: row.id,
    email: emails.get(row.user_id) ?? null,
    displayName: profiles.get(row.user_id) ?? null,
    isActive: row.is_active,
    role: row.role,
  }));

  const inviteRows = await loadPagedById<{ id: string; token: string; email_normalized: string }>(
    (afterId) => {
      let query = admin
        .from('employee_invites')
        .select('token, email_normalized')
        .eq('tenant_id', tenantId)
        .is('used_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('token', { ascending: true })
        .limit(PAGE_SIZE);
      if (afterId) query = query.gt('token', afterId);
      return query.then((result) => ({
        data: (result.data ?? []).map((row) => ({
          id: row.token,
          token: row.token,
          email_normalized: row.email_normalized,
        })),
        error: result.error,
      }));
    },
  );

  const invites: ExistingEmployeeInvite[] = inviteRows.map((row) => ({
    token: row.token,
    email: row.email_normalized,
  }));

  let rosterRows: Array<{
    id: string;
    email_normalized: string;
    full_name: string;
    imported_employee_id: string | null;
    user_id: string | null;
    invite_token: string | null;
  }> = [];
  try {
    rosterRows = await loadPagedById((afterId) => {
      let query = admin
        .from('tenant_imported_employees')
        .select('id, email_normalized, full_name, imported_employee_id, user_id, invite_token')
        .eq('tenant_id', tenantId)
        .order('id', { ascending: true })
        .limit(PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (isMissingEmployeeImportSchema({ message })) {
      return { members, invites, roster: [], schemaReady: false };
    }
    throw error;
  }

  return {
    members,
    invites,
    roster: rosterRows.map((row) => ({
      id: row.id,
      email: row.email_normalized,
      fullName: row.full_name,
      importedEmployeeId: row.imported_employee_id,
      userId: row.user_id,
      inviteToken: row.invite_token,
    })),
    schemaReady: true,
  };
}
