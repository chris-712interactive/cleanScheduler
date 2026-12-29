'use server';

import { revalidatePath } from 'next/cache';
import { getAuthContext } from '@/lib/auth/session';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { tenantRoleError } from '@/lib/auth/tenantRoleAccess';
import { resolveTenantEntitlements, resolveTenantPlanTier } from '@/lib/billing/entitlements';
import { countTeamSeatUsage } from '@/lib/billing/teamSeats';
import { createAdminClient } from '@/lib/supabase/server';
import {
  canAssignImportedVisits,
  canImportTenantEmployees,
} from '@/lib/tenant/employeeImport/access';
import {
  commitImportedCleanerReview,
  previewImportedCleanerReview,
} from '@/lib/tenant/employeeImport/assignImportedVisits';
import { commitEmployeeImport } from '@/lib/tenant/employeeImport/commit';
import {
  cleanerNamesFromScheduleCsv,
  draftsFromCleanerNames,
  loadImportedCleanerNames,
} from '@/lib/tenant/employeeImport/deriveCleaners';
import { loadEmployeeImportDirectory } from '@/lib/tenant/employeeImport/loadExisting';
import { disposeEmployeeImportDrafts } from '@/lib/tenant/employeeImport/matchExisting';
import {
  parseEmployeeColumnMap,
  parseEmployeeImportCsv,
} from '@/lib/tenant/employeeImport/parseEmployeeImportCsv';
import {
  buildEmployeeImportPreview,
  employeeImportExceedsSeats,
} from '@/lib/tenant/employeeImport/preview';
import { EMPLOYEE_IMPORT_MIGRATION_MESSAGE } from '@/lib/tenant/employeeImport/schema';
import {
  EMPLOYEE_IMPORT_MAX_BYTES,
  type CleanerReviewCommitResult,
  type CleanerReviewPreviewResult,
  type EmployeeImportCommitResult,
  type EmployeeImportDraft,
  type EmployeeImportIssue,
  type EmployeeImportPreviewResult,
  type EmployeeImportSource,
  type ParsedEmployeeCsv,
} from '@/lib/tenant/employeeImport/types';
import {
  assertPermission,
  permissionDeniedMessage,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';

type Override = { selected?: boolean; email?: string };

function actionError(error: unknown, fallback: string): string {
  return (
    permissionDeniedMessage(error) ??
    (error instanceof Error && error.message.startsWith('This action requires')
      ? error.message
      : fallback)
  );
}

async function authorizeImport(slug: string) {
  const membership = await requireTenantPortalAccess(slug, '/employees/import');
  const roleError = tenantRoleError(membership.role, 'admin');
  if (roleError) throw new Error(roleError);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  assertPermission(permissions, 'team.invite');
  if (!canImportTenantEmployees(membership.role, permissions)) {
    throw new Error('You cannot import team members.');
  }
  return { membership, admin, permissions };
}

async function readCsvText(
  formData: FormData,
  required: boolean,
): Promise<{ text: string } | { error: string }> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return required ? { error: 'Choose a CSV file to import.' } : { text: '' };
  }
  if (file.size > EMPLOYEE_IMPORT_MAX_BYTES) {
    return { error: 'That file is larger than 5 MB.' };
  }
  const name = file.name.toLowerCase();
  if (!name.endsWith('.csv') && !name.endsWith('.txt')) {
    return { error: 'Upload a .csv file. Other file types are not accepted.' };
  }
  return { text: await file.text() };
}

function readOverrides(formData: FormData): Record<string, Override> {
  const raw = String(formData.get('overrides') ?? '');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw) as Record<string, Override>;
  } catch {
    return {};
  }
}

function applyOverrides(drafts: EmployeeImportDraft[], overrides: Record<string, Override>) {
  return drafts.map((draft) => {
    const override = overrides[String(draft.sourceRow)];
    if (!override) return draft;
    return {
      ...draft,
      selected: override.selected ?? draft.selected,
      email: override.email?.trim() ? override.email.trim().toLowerCase() : draft.email,
    };
  });
}

async function planEmployeeImport(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  formData: FormData,
): Promise<
  | {
      ok: true;
      parsed: ParsedEmployeeCsv;
      dispositions: ReturnType<typeof disposeEmployeeImportDrafts>;
      source: EmployeeImportSource;
      fieldUsed: number;
      fieldLimit: number | null;
      schemaReady: boolean;
    }
  | { ok: false; error: string }
> {
  const sourceRaw = String(formData.get('import_source') ?? 'csv');
  const source: EmployeeImportSource =
    sourceRaw === 'schedule' || sourceRaw === 'visits' ? sourceRaw : 'csv';
  const overrides = readOverrides(formData);
  let parsed: ParsedEmployeeCsv;

  if (source === 'csv') {
    const file = await readCsvText(formData, true);
    if ('error' in file) return { ok: false, error: file.error };
    const mapped = parseEmployeeColumnMap(String(formData.get('column_map') ?? ''));
    const parsedCsv = parseEmployeeImportCsv(
      file.text,
      mapped && Object.keys(mapped).length > 0 ? mapped : null,
    );
    if (!parsedCsv.ok) return parsedCsv;
    parsed = parsedCsv.parsed;
  } else if (source === 'schedule') {
    const file = await readCsvText(formData, true);
    if ('error' in file) return { ok: false, error: file.error };
    const drafts = draftsFromCleanerNames(cleanerNamesFromScheduleCsv(file.text));
    parsed = {
      drafts,
      headers: [],
      fieldMap: [],
      mappedColumns: [],
      ignoredColumns: [],
    };
  } else {
    const names = await loadImportedCleanerNames(admin, tenantId);
    parsed = {
      drafts: draftsFromCleanerNames(names),
      headers: [],
      fieldMap: [],
      mappedColumns: [],
      ignoredColumns: [],
    };
  }

  parsed = { ...parsed, drafts: applyOverrides(parsed.drafts, overrides) };
  const directory = await loadEmployeeImportDirectory(admin, tenantId);
  const dispositions = disposeEmployeeImportDrafts({
    drafts: parsed.drafts,
    members: directory.members,
    invites: directory.invites,
    roster: directory.roster,
  });
  const usage = await countTeamSeatUsage(admin, tenantId);
  const entitlements = await resolveTenantEntitlements(admin, tenantId);
  return {
    ok: true,
    parsed,
    dispositions,
    source,
    fieldUsed: usage.fieldUsed,
    fieldLimit: entitlements.limits.includedFieldSeats,
    schemaReady: directory.schemaReady,
  };
}

export async function previewEmployeeImport(
  formData: FormData,
): Promise<EmployeeImportPreviewResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Workspace is required.' };
  try {
    const { membership, admin } = await authorizeImport(slug);
    const planned = await planEmployeeImport(admin, membership.tenantId, formData);
    if (!planned.ok) return planned;
    if (!planned.schemaReady) return { ok: false, error: EMPLOYEE_IMPORT_MIGRATION_MESSAGE };
    return buildEmployeeImportPreview({
      parsed: planned.parsed,
      dispositions: planned.dispositions,
      fieldUsed: planned.fieldUsed,
      fieldLimit: planned.fieldLimit,
      derived: planned.source !== 'csv',
    });
  } catch (error) {
    return { ok: false, error: actionError(error, 'Could not read that CSV.') };
  }
}

export async function commitEmployeeImportAction(
  formData: FormData,
): Promise<EmployeeImportCommitResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Workspace is required.' };
  try {
    const { membership, admin } = await authorizeImport(slug);
    const auth = await getAuthContext();
    if (!auth?.user.id) return { ok: false, error: 'Sign in again to import employees.' };
    const planned = await planEmployeeImport(admin, membership.tenantId, formData);
    if (!planned.ok) return { ok: false, error: planned.error };
    if (!planned.schemaReady) return { ok: false, error: EMPLOYEE_IMPORT_MIGRATION_MESSAGE };

    const inviteCount = planned.dispositions.filter((row) => row.willInvite).length;
    if (employeeImportExceedsSeats(inviteCount, planned.fieldUsed, planned.fieldLimit)) {
      return {
        ok: false,
        error: 'Selected people exceed the field seats on this plan. Deselect people or upgrade.',
      };
    }
    if (inviteCount === 0) {
      return {
        ok: true,
        invited: 0,
        linked: planned.dispositions.filter((row) => row.matchedMemberUserId || row.matchedRosterId)
          .length,
        skipped: planned.dispositions.filter((row) => row.action === 'skip').length,
        failed: 0,
        issues: planned.dispositions
          .filter((row) => row.action === 'skip')
          .map((row) => ({
            sourceRow: row.draft.sourceRow,
            name: row.draft.fullName ?? '',
            email: row.draft.email ?? '',
            reason: row.skipDetail ?? 'Skipped',
          })),
      };
    }

    const plan = await resolveTenantPlanTier(admin, membership.tenantId);
    const written = await commitEmployeeImport({
      admin,
      tenantId: membership.tenantId,
      actorUserId: auth.user.id,
      actorRole: membership.role,
      plan,
      source: planned.source,
      dispositions: planned.dispositions,
    });
    revalidatePath('/employees');
    revalidatePath('/employees/import');
    revalidatePath('/employees/import/assign');
    return {
      ok: written.failed === 0 || written.invited > 0,
      invited: written.invited,
      linked: written.linked,
      skipped: planned.dispositions.filter((row) => row.action === 'skip').length,
      failed: written.failed,
      emailSuppressed: written.emailSuppressed,
      error: written.error,
      issues: written.issues,
    };
  } catch (error) {
    return { ok: false, error: actionError(error, 'Could not import those employees.') };
  }
}

export async function previewImportedVisitAssignment(
  formData: FormData,
): Promise<CleanerReviewPreviewResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Workspace is required.' };
  try {
    const membership = await requireTenantPortalAccess(slug, '/employees/import/assign');
    const roleError = tenantRoleError(membership.role, 'admin');
    if (roleError) throw new Error(roleError);
    const admin = createAdminClient();
    const permissions = await resolveMembershipPermissions(admin, membership);
    assertPermission(permissions, 'team.invite');
    return previewImportedCleanerReview(
      admin,
      membership.tenantId,
      canAssignImportedVisits(membership.role, permissions),
    );
  } catch (error) {
    return { ok: false, error: actionError(error, 'Could not load imported cleaners.') };
  }
}

export async function commitImportedVisitAssignment(
  formData: FormData,
): Promise<CleanerReviewCommitResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Workspace is required.' };
  try {
    const membership = await requireTenantPortalAccess(slug, '/employees/import/assign');
    const roleError = tenantRoleError(membership.role, 'admin');
    if (roleError) throw new Error(roleError);
    const admin = createAdminClient();
    const permissions = await resolveMembershipPermissions(admin, membership);
    assertPermission(permissions, 'team.invite');
    assertPermission(permissions, 'schedule.manage');
    if (!canAssignImportedVisits(membership.role, permissions)) {
      throw new Error('You cannot assign imported visits.');
    }
    const raw = String(formData.get('choices') ?? '{}');
    const choices = JSON.parse(raw) as Record<
      string,
      {
        userIds?: string[];
        rosterIds?: string[];
        crewId?: string | null;
        separator?: string | null;
      }
    >;
    const result = await commitImportedCleanerReview({
      admin,
      tenantId: membership.tenantId,
      choices,
    });
    revalidatePath('/schedule');
    revalidatePath('/employees/import/assign');
    return result;
  } catch (error) {
    return { ok: false, error: actionError(error, 'Could not assign imported visits.') };
  }
}

export type { EmployeeImportIssue };
