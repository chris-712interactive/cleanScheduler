import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

export async function resolveAcceptedInviteRoleId(
  admin: SupabaseClient<Database>,
  invite: { tenant_id: string; role_id: string | null },
): Promise<{ ok: true; roleId: string | null } | { ok: false; error: string }> {
  const roleId = invite.role_id?.trim() || null;
  if (!roleId) return { ok: true, roleId: null };

  const { data: role, error } = await admin
    .from('tenant_roles')
    .select('id, tenant_id, slug, base_role')
    .eq('id', roleId)
    .maybeSingle();

  if (error || !role) {
    return { ok: false, error: 'This invite names a role that is no longer available.' };
  }
  if (role.tenant_id !== invite.tenant_id) {
    return { ok: false, error: 'This invite names a role from another workspace.' };
  }
  if (role.slug === 'owner' || role.base_role === 'owner') {
    return { ok: false, error: 'This invite cannot assign the Owner role.' };
  }
  return { ok: true, roleId: role.id };
}
