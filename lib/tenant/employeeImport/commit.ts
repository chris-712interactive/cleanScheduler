import type { SupabaseClient } from '@supabase/supabase-js';
import type { TenantRole } from '@/lib/auth/types';
import type { EntitlementPlanKey } from '@/lib/billing/entitlements';
import { issueEmployeeInvite } from '@/lib/tenant/issueEmployeeInvite';
import type { Database } from '@/lib/supabase/database.types';
import {
  EMPLOYEE_IMPORT_MIGRATION_MESSAGE,
  isMissingEmployeeImportSchema,
} from '@/lib/tenant/employeeImport/schema';
import type {
  EmployeeImportDisposition,
  EmployeeImportIssue,
  EmployeeImportSource,
} from '@/lib/tenant/employeeImport/types';

type Admin = SupabaseClient<Database>;

async function rememberImportedEmployeeId(params: {
  admin: Admin;
  tenantId: string;
  source: EmployeeImportSource;
  row: EmployeeImportDisposition;
}): Promise<string | null> {
  const importedEmployeeId = params.row.draft.importedEmployeeId;
  if (!importedEmployeeId || !params.row.draft.email || !params.row.draft.fullName) return null;

  if (params.row.matchedRosterId) {
    const updated = await params.admin
      .from('tenant_imported_employees')
      .update({
        imported_employee_id: importedEmployeeId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.row.matchedRosterId)
      .eq('tenant_id', params.tenantId)
      .is('imported_employee_id', null);
    return updated.error?.message ?? null;
  }

  const membership = params.row.matchedMemberUserId
    ? await params.admin
        .from('tenant_memberships')
        .select('id')
        .eq('tenant_id', params.tenantId)
        .eq('user_id', params.row.matchedMemberUserId)
        .maybeSingle()
    : { data: null };

  const inserted = await params.admin.from('tenant_imported_employees').insert({
    tenant_id: params.tenantId,
    full_name: params.row.draft.fullName,
    email_normalized: params.row.draft.email.toLowerCase(),
    phone: params.row.draft.phone,
    imported_employee_id: importedEmployeeId,
    source: params.source,
    invite_token: params.row.matchedInviteToken,
    user_id: params.row.matchedMemberUserId,
    membership_id: membership.data?.id ?? null,
  });
  return inserted.error?.message ?? null;
}

export async function commitEmployeeImport(params: {
  admin: Admin;
  tenantId: string;
  actorUserId: string;
  actorRole: TenantRole;
  plan: EntitlementPlanKey;
  source: EmployeeImportSource;
  dispositions: EmployeeImportDisposition[];
}): Promise<{
  invited: number;
  linked: number;
  failed: number;
  emailSuppressed: boolean;
  issues: EmployeeImportIssue[];
  error?: string;
}> {
  const issues: EmployeeImportIssue[] = [];
  let invited = 0;
  let linked = 0;
  let failed = 0;
  let emailSuppressed = false;

  for (const row of params.dispositions) {
    if (row.action === 'skip') {
      issues.push({
        sourceRow: row.draft.sourceRow,
        name: row.draft.fullName ?? '',
        email: row.draft.email ?? '',
        reason: row.skipDetail ?? 'Skipped',
      });
      if (row.matchedMemberUserId || row.matchedRosterId || row.matchedInviteToken) {
        const rememberError = await rememberImportedEmployeeId({
          admin: params.admin,
          tenantId: params.tenantId,
          source: params.source,
          row,
        });
        if (rememberError) {
          if (isMissingEmployeeImportSchema({ message: rememberError })) {
            return {
              invited,
              linked,
              failed: failed + 1,
              emailSuppressed,
              issues,
              error: EMPLOYEE_IMPORT_MIGRATION_MESSAGE,
            };
          }
        } else {
          linked += 1;
        }
      }
      continue;
    }
    if (!row.draft.email || !row.draft.fullName) {
      failed += 1;
      issues.push({
        sourceRow: row.draft.sourceRow,
        name: row.draft.fullName ?? '',
        email: row.draft.email ?? '',
        reason: 'A name and email are required.',
      });
      continue;
    }

    const issued = await issueEmployeeInvite({
      admin: params.admin,
      tenantId: params.tenantId,
      email: row.draft.email,
      invitedRole: 'employee',
      invitedByUserId: params.actorUserId,
      actorRole: params.actorRole,
      plan: params.plan,
    });
    if (!issued.ok) {
      failed += 1;
      issues.push({
        sourceRow: row.draft.sourceRow,
        name: row.draft.fullName,
        email: row.draft.email,
        reason: issued.error,
      });
      continue;
    }
    if (issued.emailSuppressed) emailSuppressed = true;

    const rosterWrite = await params.admin.from('tenant_imported_employees').insert({
      tenant_id: params.tenantId,
      full_name: row.draft.fullName,
      email_normalized: row.draft.email.toLowerCase(),
      phone: row.draft.phone,
      imported_employee_id: row.draft.importedEmployeeId,
      source: params.source,
      invite_token: issued.token,
    });
    if (rosterWrite.error) {
      await params.admin.from('employee_invites').delete().eq('token', issued.token);
      if (isMissingEmployeeImportSchema(rosterWrite.error)) {
        return {
          invited,
          linked,
          failed: failed + 1,
          emailSuppressed,
          issues,
          error: EMPLOYEE_IMPORT_MIGRATION_MESSAGE,
        };
      }
      failed += 1;
      issues.push({
        sourceRow: row.draft.sourceRow,
        name: row.draft.fullName,
        email: row.draft.email,
        reason: rosterWrite.error.message,
      });
      continue;
    }
    invited += 1;
  }

  return { invited, linked, failed, emailSuppressed, issues };
}
