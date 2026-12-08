'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/server';
import { tenantRoleError } from '@/lib/auth/tenantRoleAccess';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { assertMeteredLimit, checkLimit, isLimitExceededError } from '@/lib/billing/checkLimit';
import { parseColumnMap } from '@/lib/tenant/customerImport/columnMap';
import { parseCustomerImportCsv } from '@/lib/tenant/customerImport/parseCustomerImportCsv';
import { loadExistingCustomersForImport } from '@/lib/tenant/customerImport/loadExistingCustomers';
import { disposeCustomerImportDrafts } from '@/lib/tenant/customerImport/matchExisting';
import { LOGIN_DETAILS_UNCHANGED } from '@/lib/tenant/customerImport/matchExisting';
import {
  applyCustomerImportCap,
  buildCustomerImportPreview,
  customerImportCapAdditions,
  CUSTOMER_IMPORT_PLAN_LIMIT_ERROR,
  customerImportExceedsPlan,
} from '@/lib/tenant/customerImport/preview';
import { commitCustomerImport as writeCustomerImport } from '@/lib/tenant/customerImport/commit';
import {
  CUSTOMER_IMPORT_MAX_BYTES,
  type CustomerImportCommitResult,
  type CustomerImportDisposition,
  type CustomerImportDuplicateMode,
  type CustomerImportIssue,
  type CustomerImportMappingMode,
  type CustomerImportOptions,
  type CustomerImportPreviewResult,
} from '@/lib/tenant/customerImport/types';
import {
  assertPermission,
  permissionDeniedMessage,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';

const SOURCES = new Set(['auto', 'jobber', 'zenmaid', 'housecall_pro', 'generic']);

function readOptions(formData: FormData): CustomerImportOptions {
  const sourceRaw = String(formData.get('import_source') ?? 'auto');
  const source = SOURCES.has(sourceRaw) ? (sourceRaw as CustomerImportOptions['source']) : 'auto';
  const duplicateRaw = String(formData.get('duplicate_mode') ?? 'skip');
  const duplicateMode: CustomerImportDuplicateMode = duplicateRaw === 'update' ? 'update' : 'skip';
  const mappingRaw = String(formData.get('mapping_mode') ?? 'preset');
  const mappingMode: CustomerImportMappingMode = mappingRaw === 'custom' ? 'custom' : 'preset';
  return {
    skipArchived: String(formData.get('skip_archived') ?? 'on') !== 'off',
    includeUnmatchedCustomFields: String(formData.get('include_custom_fields') ?? '') === 'on',
    duplicateMode,
    source,
    mappingMode,
    columnMap: parseColumnMap(String(formData.get('column_map') ?? '')),
  };
}

async function readCsvText(formData: FormData): Promise<{ text: string } | { error: string }> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose a CSV file to import.' };
  }
  if (file.size > CUSTOMER_IMPORT_MAX_BYTES) {
    return { error: 'That file is larger than 5 MB.' };
  }
  const name = file.name.toLowerCase();
  const mime = file.type.toLowerCase();
  const csvName = name.endsWith('.csv') || name.endsWith('.txt');
  const csvMime =
    mime === '' ||
    mime === 'text/csv' ||
    mime === 'text/plain' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/csv';
  if (!csvName || !csvMime) {
    return { error: 'Upload a .csv file. Other file types are not accepted.' };
  }
  return { text: await file.text() };
}

async function authorizeImport(slug: string) {
  const membership = await requireTenantPortalAccess(slug, '/customers/import');
  const roleError = tenantRoleError(membership.role, 'admin');
  if (roleError) {
    throw new Error(roleError);
  }
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  assertPermission(permissions, 'customers.manage');
  return { membership, admin };
}

function actionError(error: unknown, fallback: string): string {
  return (
    permissionDeniedMessage(error) ??
    (error instanceof Error && error.message.startsWith('This action requires')
      ? error.message
      : fallback)
  );
}

function loginDetailsSummary(dispositions: CustomerImportDisposition[]): string | null {
  const count = dispositions.filter(
    (row) => row.action === 'update' && row.draft.warnings.includes(LOGIN_DETAILS_UNCHANGED),
  ).length;
  if (count === 0) return null;
  return `Login details not changed for ${count} customer${count === 1 ? '' : 's'}.`;
}

function draftName(disposition: CustomerImportDisposition): string {
  const name = [disposition.draft.firstName, disposition.draft.lastName].filter(Boolean).join(' ');
  return name || 'Unnamed';
}

function issuesFromDispositions(
  dispositions: CustomerImportDisposition[],
  failed: CustomerImportDisposition[],
  failureMessage: string | undefined,
): CustomerImportIssue[] {
  const issues: CustomerImportIssue[] = [];
  for (const row of dispositions) {
    if (
      row.skipReason !== 'missing_name' &&
      row.skipReason !== 'invalid' &&
      row.skipReason !== 'plan_limit'
    ) {
      continue;
    }
    issues.push({
      sourceRow: row.draft.sourceRow ?? null,
      name: draftName(row),
      email: row.draft.email,
      reason:
        row.skipReason === 'missing_name'
          ? 'Missing name'
          : row.skipReason === 'plan_limit'
            ? CUSTOMER_IMPORT_PLAN_LIMIT_ERROR
            : 'Invalid row',
    });
  }
  for (const row of failed) {
    issues.push({
      sourceRow: row.draft.sourceRow ?? null,
      name: draftName(row),
      email: row.draft.email,
      reason: failureMessage ?? 'Could not save this row.',
    });
  }
  return issues;
}

export async function previewCustomerImport(
  formData: FormData,
): Promise<CustomerImportPreviewResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Workspace is required.' };

  try {
    const { membership, admin } = await authorizeImport(slug);
    const file = await readCsvText(formData);
    if ('error' in file) return { ok: false, error: file.error };

    const options = readOptions(formData);
    const parsed = parseCustomerImportCsv(file.text, options);
    if (!parsed.ok) return { ok: false, error: parsed.error };

    const existing = await loadExistingCustomersForImport(admin, membership.tenantId);
    const matched = disposeCustomerImportDrafts(parsed.parsed.drafts, existing, options);
    const current = await checkLimit(admin, membership.tenantId, 'maxActiveCustomers', 0);
    const dispositions = applyCustomerImportCap(
      matched,
      current.snapshot.used,
      current.snapshot.limit,
    );

    return buildCustomerImportPreview({
      source: parsed.parsed.source,
      dispositions,
      mappedColumns: parsed.parsed.mappedColumns,
      ignoredColumns: parsed.parsed.ignoredColumns,
      headers: parsed.parsed.headers,
      fieldMap: parsed.parsed.fieldMap,
      mappingNote: parsed.parsed.mappingNote,
      mappingMode: parsed.parsed.mappingMode,
      usedCustomers: current.snapshot.used,
      customerLimit: current.snapshot.limit,
    });
  } catch (error) {
    return { ok: false, error: actionError(error, 'Could not read that CSV.') };
  }
}

export async function commitCustomerImport(
  formData: FormData,
): Promise<CustomerImportCommitResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Workspace is required.' };

  try {
    const { membership, admin } = await authorizeImport(slug);
    const file = await readCsvText(formData);
    if ('error' in file) return { ok: false, error: file.error };

    const options = readOptions(formData);
    const parsed = parseCustomerImportCsv(file.text, options);
    if (!parsed.ok) return { ok: false, error: parsed.error };

    const existing = await loadExistingCustomersForImport(admin, membership.tenantId);
    const matched = disposeCustomerImportDrafts(parsed.parsed.drafts, existing, options);
    const current = await checkLimit(admin, membership.tenantId, 'maxActiveCustomers', 0);
    const dispositions = applyCustomerImportCap(
      matched,
      current.snapshot.used,
      current.snapshot.limit,
    );
    const newCustomers = customerImportCapAdditions(dispositions);

    if (customerImportExceedsPlan(current.snapshot.used, newCustomers, current.snapshot.limit)) {
      return {
        ok: false,
        limitExceeded: true,
        error: `This file would add ${newCustomers} customers and your plan allows ${current.snapshot.limit ?? 0}.`,
      };
    }

    if (newCustomers > 0) {
      await assertMeteredLimit(admin, membership.tenantId, 'maxActiveCustomers', newCustomers);
    }

    const written = await writeCustomerImport({
      admin,
      tenantId: membership.tenantId,
      dispositions,
    });

    const skipped = dispositions.filter((row) => row.action === 'skip').length;
    const issues = issuesFromDispositions(dispositions, written.failedDispositions, written.error);

    if (
      written.created === 0 &&
      written.updated === 0 &&
      written.propertiesAdded === 0 &&
      written.failed > 0
    ) {
      return {
        ok: false,
        error: written.error ?? 'Import failed before any customers were saved.',
        created: 0,
        updated: 0,
        propertiesAdded: 0,
        skipped,
        failed: written.failed,
        issues,
      };
    }

    revalidatePath('/customers');
    revalidatePath('/getting-started');
    revalidatePath('/');

    return {
      ok: true,
      created: written.created,
      updated: written.updated,
      propertiesAdded: written.propertiesAdded,
      skipped,
      failed: written.failed,
      segmentSkipSummary: written.segmentSkipSummary,
      loginDetailsSummary: loginDetailsSummary(dispositions),
      error: written.failed > 0 ? written.error : undefined,
      issues,
    };
  } catch (error) {
    if (isLimitExceededError(error)) {
      return { ok: false, limitExceeded: true, error: error.message };
    }
    return { ok: false, error: actionError(error, 'Could not import that CSV.') };
  }
}
