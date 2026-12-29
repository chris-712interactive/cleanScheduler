import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { assignImportedVisitsForAcceptedEmployee } from '@/lib/tenant/employeeImport/assignImportedVisits';
import { isMissingEmployeeImportSchema } from '@/lib/tenant/employeeImport/schema';

type Admin = SupabaseClient<Database>;

/**
 * After either invite acceptance path, link the imported roster row and assign
 * waiting visits. A new account takes the imported name. An existing account
 * keeps its display name. Missing 0182 is ignored so acceptance still works.
 */
export async function onImportedEmployeeInviteAccepted(
  admin: Admin,
  params: {
    tenantId: string;
    inviteToken: string;
    userId: string;
    email: string;
    isNewAccount: boolean;
  },
): Promise<void> {
  const lookup = await admin
    .from('tenant_imported_employees')
    .select('id, full_name, membership_id')
    .eq('tenant_id', params.tenantId)
    .eq('invite_token', params.inviteToken)
    .maybeSingle();
  if (lookup.error) {
    if (isMissingEmployeeImportSchema(lookup.error)) return;
    const byEmail = await admin
      .from('tenant_imported_employees')
      .select('id, full_name, membership_id')
      .eq('tenant_id', params.tenantId)
      .eq('email_normalized', params.email.toLowerCase())
      .maybeSingle();
    if (byEmail.error) return;
    if (!byEmail.data) return;
    await finishAccept(admin, params, byEmail.data);
    return;
  }
  let row = lookup.data;
  if (!row) {
    const byEmail = await admin
      .from('tenant_imported_employees')
      .select('id, full_name, membership_id')
      .eq('tenant_id', params.tenantId)
      .eq('email_normalized', params.email.toLowerCase())
      .maybeSingle();
    if (byEmail.error || !byEmail.data) return;
    row = byEmail.data;
  }

  await finishAccept(admin, params, row);
}

async function finishAccept(
  admin: Admin,
  params: {
    tenantId: string;
    userId: string;
    isNewAccount: boolean;
  },
  row: { id: string; full_name: string },
): Promise<void> {
  const membership = await admin
    .from('tenant_memberships')
    .select('id')
    .eq('tenant_id', params.tenantId)
    .eq('user_id', params.userId)
    .maybeSingle();

  await admin
    .from('tenant_imported_employees')
    .update({
      user_id: params.userId,
      membership_id: membership.data?.id ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', row.id)
    .eq('tenant_id', params.tenantId);

  if (params.isNewAccount && row.full_name.trim()) {
    await admin
      .from('user_profiles')
      .update({ display_name: row.full_name.trim() })
      .eq('user_id', params.userId);
  }

  await assignImportedVisitsForAcceptedEmployee(admin, params.tenantId, params.userId);
}
