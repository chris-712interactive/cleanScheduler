import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  DEFAULT_JOB_TYPE_CATALOG,
  DEFAULT_JOB_TYPE_PROPERTY_KINDS,
} from '@/lib/tenant/defaultJobTypeCatalog';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import {
  isMissingServiceImportSchema,
  SERVICE_IMPORT_MIGRATION_MESSAGE,
} from '@/lib/tenant/serviceImport/schema';
import type {
  ExistingServiceOffer,
  ExistingServiceTemplate,
} from '@/lib/tenant/serviceImport/types';

type Admin = SupabaseClient<Database>;
const PAGE_SIZE = 1000;

async function loadPagedById<T extends { id: string }>(
  fetchPage: (
    afterId: string | null,
  ) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let afterId: string | null = null;
  for (;;) {
    const { data, error } = await fetchPage(afterId);
    if (error) {
      if (isMissingServiceImportSchema(error)) {
        throw new Error(SERVICE_IMPORT_MIGRATION_MESSAGE);
      }
      throw new Error(error.message);
    }
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0) break;
    afterId = page[page.length - 1]!.id;
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

/** Built-in rows the import RPC seeds when the catalog is empty. Preview only; nothing is written. */
export function previewBuiltInServiceTemplates(): ExistingServiceTemplate[] {
  return DEFAULT_JOB_TYPE_CATALOG.flatMap((definition) =>
    DEFAULT_JOB_TYPE_PROPERTY_KINDS.map((jobType) => ({
      id: `preview-seed:${definition.serviceLabel}:${jobType}`,
      name: definition.name,
      serviceLabel: definition.serviceLabel,
      jobType,
      isActive: true,
      isSystemDefault: true,
      amountCents: null,
      importedServiceId: null,
      importedServiceSource: null,
    })),
  );
}

export function templatesForServiceImportPreview(
  templates: ExistingServiceTemplate[],
): ExistingServiceTemplate[] {
  return templates.length === 0 ? previewBuiltInServiceTemplates() : templates;
}

export async function loadExistingServiceTemplates(
  admin: Admin,
  tenantId: string,
): Promise<ExistingServiceTemplate[]> {
  const rows = await loadPagedById<{
    id: string;
    name: string;
    service_label: string | null;
    job_type: string | null;
    is_active: boolean;
    is_system_default: boolean | null;
    amount_cents: number | null;
    imported_service_id: string | null;
    imported_service_source: string | null;
  }>((afterId) => {
    let query = admin
      .from('tenant_service_templates')
      .select(
        'id, name, service_label, job_type, is_active, is_system_default, amount_cents, imported_service_id, imported_service_source',
      )
      .eq('tenant_id', tenantId)
      .eq('kind', 'service_line')
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });

  return rows
    .filter((row) => row.job_type)
    .map((row) => ({
      id: row.id,
      name: row.name,
      serviceLabel: (row.service_label || row.name).trim(),
      jobType: row.job_type as CustomerPropertyKind,
      isActive: row.is_active,
      isSystemDefault: row.is_system_default ?? false,
      amountCents: row.amount_cents,
      importedServiceId: row.imported_service_id,
      importedServiceSource: row.imported_service_source,
    }));
}

export async function loadExistingServiceOffers(
  admin: Admin,
  tenantId: string,
): Promise<ExistingServiceOffer[]> {
  const rows = await loadPagedById<{
    id: string;
    name: string;
    audience: string;
    service_template_id: string | null;
    is_active: boolean;
    imported_service_id: string | null;
    imported_service_source: string | null;
  }>((afterId) => {
    let query = admin
      .from('tenant_instant_booking_offers')
      .select(
        'id, name, audience, service_template_id, is_active, imported_service_id, imported_service_source',
      )
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    audience: row.audience,
    serviceTemplateId: row.service_template_id,
    isActive: row.is_active,
    importedServiceId: row.imported_service_id,
    importedServiceSource: row.imported_service_source,
  }));
}

export async function countCustomServiceTypes(admin: Admin, tenantId: string): Promise<number> {
  const { count, error } = await admin
    .from('tenant_service_templates')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('kind', 'service_line')
    .eq('is_system_default', false);
  if (error) throw new Error(error.message);
  return count ?? 0;
}
