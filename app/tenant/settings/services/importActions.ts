'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { tenantRoleError } from '@/lib/auth/tenantRoleAccess';
import { isFeatureEnabled, resolveTenantPlanTier } from '@/lib/billing/entitlements';
import { createAdminClient } from '@/lib/supabase/server';
import { canImportTenantServices } from '@/lib/tenant/serviceImport/access';
import { commitServiceImport } from '@/lib/tenant/serviceImport/commit';
import {
  countCustomServiceTypes,
  loadExistingServiceOffers,
  loadExistingServiceTemplates,
  templatesForServiceImportPreview,
} from '@/lib/tenant/serviceImport/loadExisting';
import { disposeServiceImportDrafts } from '@/lib/tenant/serviceImport/matchExisting';
import {
  parseServiceColumnMap,
  parseServiceImportCsv,
} from '@/lib/tenant/serviceImport/parseServiceImportCsv';
import { buildServiceImportPreview } from '@/lib/tenant/serviceImport/preview';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import { capabilitiesForSegment } from '@/lib/tenant/serviceSegment';
import { parseCustomerPropertyKind } from '@/lib/tenant/quoteStructuredFields';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import {
  SERVICE_IMPORT_MAX_BYTES,
  type ServiceImportCommitResult,
  type ServiceImportDraft,
  type ServiceImportMappingMode,
  type ServiceImportPreviewResult,
  type ServiceImportSourceChoice,
} from '@/lib/tenant/serviceImport/types';

type Override = { selected?: boolean };

async function authorizeImport(slug: string) {
  const membership = await requireTenantPortalAccess(slug, '/settings/services/import');
  const roleError = tenantRoleError(membership.role, 'admin');
  if (roleError) throw new Error(roleError);
  if (!canImportTenantServices(membership.role)) {
    throw new Error('Only owners and admins can import services.');
  }
  return { membership, admin: createAdminClient() };
}

async function readCsvText(formData: FormData): Promise<{ text: string } | { error: string }> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose a CSV file to import.' };
  }
  if (file.size > SERVICE_IMPORT_MAX_BYTES) {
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

function applyOverrides(drafts: ServiceImportDraft[], overrides: Record<string, Override>) {
  return drafts.map((draft) => {
    const override = overrides[String(draft.sourceRow)];
    if (!override || override.selected == null) return draft;
    return { ...draft, selected: override.selected && draft.error == null };
  });
}

function defaultKindForSegment(
  requested: string,
  kinds: CustomerPropertyKind[],
): CustomerPropertyKind {
  const parsed = parseCustomerPropertyKind(requested);
  if (parsed && kinds.includes(parsed)) return parsed;
  if (kinds.includes('commercial') && !kinds.includes('residential')) return 'commercial';
  return kinds[0] ?? 'residential';
}

async function planServiceImport(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  formData: FormData,
) {
  const file = await readCsvText(formData);
  if ('error' in file) return { ok: false as const, error: file.error };
  const sourceRaw = String(formData.get('import_source') ?? 'auto');
  const source: ServiceImportSourceChoice =
    sourceRaw === 'jobber' || sourceRaw === 'housecall' || sourceRaw === 'generic'
      ? sourceRaw
      : 'auto';
  const mappingMode: ServiceImportMappingMode =
    String(formData.get('mapping_mode') ?? '') === 'custom' ? 'custom' : 'preset';
  const segment = await loadTenantServiceSegment(admin, tenantId);
  const capabilities = capabilitiesForSegment(segment);
  const defaultPropertyKind = defaultKindForSegment(
    String(formData.get('default_property_kind') ?? ''),
    capabilities.propertyKinds,
  );
  const parsedCsv = parseServiceImportCsv(file.text, {
    source,
    mappingMode,
    columnMap: parseServiceColumnMap(String(formData.get('column_map') ?? '')),
    defaultPropertyKind,
    serviceSegment: segment,
  });
  if (!parsedCsv.ok) return parsedCsv;

  const drafts = applyOverrides(parsedCsv.parsed.drafts, readOverrides(formData));
  const [templates, offers, customCount, tier] = await Promise.all([
    loadExistingServiceTemplates(admin, tenantId),
    loadExistingServiceOffers(admin, tenantId),
    countCustomServiceTypes(admin, tenantId),
    resolveTenantPlanTier(admin, tenantId),
  ]);
  const customTypesEnabled = isFeatureEnabled(tier, 'customServiceTypes');
  const dispositions = disposeServiceImportDrafts({
    drafts,
    templates: templatesForServiceImportPreview(templates),
    offers,
    source: parsedCsv.parsed.source,
    customTypesEnabled,
    customCount,
  });
  return {
    ok: true as const,
    parsed: parsedCsv.parsed,
    dispositions,
    customCount,
    customTypesEnabled,
    defaultPropertyKind,
  };
}

export async function previewServiceImport(
  formData: FormData,
): Promise<ServiceImportPreviewResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { ok: false, error: 'Missing workspace.' };
  try {
    const { membership, admin } = await authorizeImport(slug);
    const planned = await planServiceImport(admin, membership.tenantId, formData);
    if (!planned.ok) return planned;
    return {
      ok: true,
      ...buildServiceImportPreview({
        parsed: planned.parsed,
        dispositions: planned.dispositions,
        customCount: planned.customCount,
        customTypesEnabled: planned.customTypesEnabled,
        defaultPropertyKind: planned.defaultPropertyKind,
      }),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not preview that file.',
    };
  }
}

export async function commitServiceImportAction(
  formData: FormData,
): Promise<ServiceImportCommitResult> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) {
    return {
      ok: false,
      createdJobTypes: 0,
      createdOffers: 0,
      linked: 0,
      skipped: 0,
      issues: [],
      error: 'Missing workspace.',
    };
  }
  try {
    const { membership, admin } = await authorizeImport(slug);
    const planned = await planServiceImport(admin, membership.tenantId, formData);
    if (!planned.ok) {
      return {
        ok: false,
        createdJobTypes: 0,
        createdOffers: 0,
        linked: 0,
        skipped: 0,
        issues: [],
        error: planned.error,
      };
    }
    const committed = await commitServiceImport({
      admin,
      tenantId: membership.tenantId,
      source: planned.parsed.source,
      allowCustom: planned.customTypesEnabled,
      dispositions: planned.dispositions,
    });
    if (committed.error) {
      return { ok: false, ...committed };
    }
    revalidatePath('/tenant/settings/services', 'page');
    revalidatePath('/tenant/settings/services/import', 'page');
    revalidatePath('/tenant/settings/booking-requests', 'page');
    revalidatePath('/tenant/quotes', 'page');
    return { ok: true, ...committed };
  } catch (error) {
    return {
      ok: false,
      createdJobTypes: 0,
      createdOffers: 0,
      linked: 0,
      skipped: 0,
      issues: [],
      error: error instanceof Error ? error.message : 'Could not import those services.',
    };
  }
}
