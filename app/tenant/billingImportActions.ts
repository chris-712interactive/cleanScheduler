'use server';

import { revalidatePath } from 'next/cache';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { tenantRoleError } from '@/lib/auth/tenantRoleAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { canImportTenantInvoices, canImportTenantQuotes } from '@/lib/tenant/billingImport/access';
import { commitBillingImport } from '@/lib/tenant/billingImport/commit';
import {
  loadBillingImportCustomers,
  loadImportedInvoices,
  loadImportedQuotes,
  loadNativeInvoices,
  loadNativeQuotes,
} from '@/lib/tenant/billingImport/loadExisting';
import { disposeBillingImportDrafts } from '@/lib/tenant/billingImport/matchExisting';
import {
  parseBillingColumnMap,
  parseBillingImportCsv,
} from '@/lib/tenant/billingImport/parseBillingImportCsv';
import { buildBillingImportPreview } from '@/lib/tenant/billingImport/preview';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import {
  BILLING_IMPORT_MAX_BYTES,
  type BillingImportCommitResult,
  type BillingImportDraft,
  type BillingImportKind,
  type BillingImportMappingMode,
  type BillingImportPlanOptions,
  type BillingImportPreviewResult,
  type BillingImportSourceChoice,
} from '@/lib/tenant/billingImport/types';

type Override = { selected?: boolean };

function pathFor(kind: BillingImportKind): string {
  return kind === 'quote' ? '/quotes/import' : '/billing/invoices/import';
}

async function authorizeImport(slug: string, kind: BillingImportKind) {
  const membership = await requireTenantPortalAccess(slug, pathFor(kind));
  const roleError = tenantRoleError(membership.role, 'admin');
  if (roleError) throw new Error(roleError);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const allowed =
    kind === 'quote'
      ? canImportTenantQuotes(membership.role, permissions)
      : canImportTenantInvoices(membership.role, permissions);
  if (!allowed) {
    throw new Error(
      kind === 'quote'
        ? 'Only owners and admins with quote and customer access can import quotes.'
        : 'Only owners and admins with billing and customer access can import invoices.',
    );
  }
  const auth = await requirePortalAccess('tenant', pathFor(kind));
  return { membership, admin, actorUserId: auth.user.id };
}

async function readCsvText(formData: FormData): Promise<{ text: string } | { error: string }> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose a CSV file to import.' };
  }
  if (file.size > BILLING_IMPORT_MAX_BYTES) {
    return { error: 'That file is larger than 5 MB.' };
  }
  const name = file.name.toLowerCase();
  const mime = (file.type || '').toLowerCase();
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

function readOverrides(formData: FormData): Record<string, Override> {
  const raw = String(formData.get('overrides') ?? '');
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, Override>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, Override> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!/^\d+$/.test(key) || !value || typeof value !== 'object') continue;
      clean[key] = {
        selected: value.selected === true ? true : value.selected === false ? false : undefined,
      };
    }
    return clean;
  } catch {
    return {};
  }
}

function applyOverrides(drafts: BillingImportDraft[], overrides: Record<string, Override>) {
  return drafts.map((draft) => {
    const override = overrides[String(draft.sourceRow)];
    if (!override || override.selected == null) return draft;
    return {
      ...draft,
      selected: override.selected && draft.error == null,
      explicitSelected: true,
    };
  });
}

function readPlanOptions(formData: FormData): BillingImportPlanOptions {
  const dueRaw = String(formData.get('due_date_days') ?? '').trim();
  const dueDateDays = dueRaw === '' ? null : Number(dueRaw);
  return {
    saveQuotesAsDrafts: String(formData.get('save_quotes_as_drafts') ?? '') === 'on',
    includeDraftQuotes: String(formData.get('include_draft_quotes') ?? '') === 'on',
    dueDateDays:
      dueDateDays != null && Number.isInteger(dueDateDays) && dueDateDays >= 0 && dueDateDays <= 365
        ? dueDateDays
        : null,
  };
}

async function planBillingImport(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  kind: BillingImportKind,
  formData: FormData,
) {
  const file = await readCsvText(formData);
  if ('error' in file) return { ok: false as const, error: file.error };
  const sourceRaw = String(formData.get('import_source') ?? 'auto');
  const source: BillingImportSourceChoice =
    sourceRaw === 'jobber' || sourceRaw === 'housecall' || sourceRaw === 'generic'
      ? sourceRaw
      : 'auto';
  const mappingMode: BillingImportMappingMode =
    String(formData.get('mapping_mode') ?? '') === 'custom' ? 'custom' : 'preset';
  const parsedCsv = parseBillingImportCsv(file.text, {
    kind,
    source,
    mappingMode,
    columnMap: parseBillingColumnMap(String(formData.get('column_map') ?? '')),
  });
  if (!parsedCsv.ok) return parsedCsv;

  const drafts = applyOverrides(parsedCsv.parsed.drafts, readOverrides(formData));
  const [customers, importedQuotes, importedInvoices, nativeQuotes, nativeInvoices] =
    await Promise.all([
      loadBillingImportCustomers(admin, tenantId),
      kind === 'quote' ? loadImportedQuotes(admin, tenantId) : Promise.resolve([]),
      kind === 'invoice' ? loadImportedInvoices(admin, tenantId) : Promise.resolve([]),
      kind === 'quote' ? loadNativeQuotes(admin, tenantId) : Promise.resolve([]),
      kind === 'invoice' ? loadNativeInvoices(admin, tenantId) : Promise.resolve([]),
    ]);
  const dispositions = disposeBillingImportDrafts({
    kind,
    source: parsedCsv.parsed.source,
    drafts,
    customers,
    importedQuotes,
    importedInvoices,
    nativeQuotes,
    nativeInvoices,
    options: readPlanOptions(formData),
  });
  return { ok: true as const, parsed: parsedCsv.parsed, dispositions };
}

async function previewKind(
  formData: FormData,
  kind: BillingImportKind,
): Promise<BillingImportPreviewResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Missing workspace.' };
  try {
    const { membership, admin } = await authorizeImport(slug, kind);
    const planned = await planBillingImport(admin, membership.tenantId, kind, formData);
    if (!planned.ok) return planned;
    return {
      ok: true,
      ...buildBillingImportPreview({
        parsed: planned.parsed,
        dispositions: planned.dispositions,
      }),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not preview that file.',
    };
  }
}

async function commitKind(
  formData: FormData,
  kind: BillingImportKind,
): Promise<BillingImportCommitResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) {
    return { ok: false, created: 0, skipped: 0, issues: [], error: 'Missing workspace.' };
  }
  try {
    const { membership, admin, actorUserId } = await authorizeImport(slug, kind);
    const planned = await planBillingImport(admin, membership.tenantId, kind, formData);
    if (!planned.ok) {
      return { ok: false, created: 0, skipped: 0, issues: [], error: planned.error };
    }
    const committed = await commitBillingImport({
      admin,
      tenantId: membership.tenantId,
      actorUserId,
      kind,
      source: planned.parsed.source,
      dispositions: planned.dispositions,
    });
    if (committed.error) return { ok: false, ...committed };
    if (kind === 'quote') {
      revalidatePath('/tenant/quotes', 'page');
      revalidatePath('/tenant/quotes/import', 'page');
    } else {
      revalidatePath('/tenant/billing/invoices', 'page');
      revalidatePath('/tenant/billing/invoices/import', 'page');
    }
    return { ok: true, ...committed };
  } catch (error) {
    return {
      ok: false,
      created: 0,
      skipped: 0,
      issues: [],
      error: error instanceof Error ? error.message : 'Could not import those documents.',
    };
  }
}

export async function previewQuoteImport(formData: FormData) {
  return previewKind(formData, 'quote');
}

export async function commitQuoteImportAction(formData: FormData) {
  return commitKind(formData, 'quote');
}

export async function previewInvoiceImport(formData: FormData) {
  return previewKind(formData, 'invoice');
}

export async function commitInvoiceImportAction(formData: FormData) {
  return commitKind(formData, 'invoice');
}
