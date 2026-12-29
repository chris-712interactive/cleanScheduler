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
      if (row.matchedMemberUserId || row.matchedRosterId) linked += 1;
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
