import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import {
  DEFAULT_JOB_TYPE_CATALOG,
  DEFAULT_JOB_TYPE_PROPERTY_KINDS,
  defaultCrewSizeForJobType,
  defaultHoursForJobType,
  type ServiceTemplateScheduleRole,
} from '@/lib/tenant/defaultJobTypeCatalog';
import type { ChecklistTemplateItem } from '@/lib/visits/visitChecklist';
import { parseChecklistTemplateItems } from '@/lib/visits/visitChecklist';

type Admin = SupabaseClient<Database>;

export type JobTypeCatalogEntry = {
  id: string;
  service_label: string;
  name: string;
  job_type: CustomerPropertyKind;
  estimated_hours: number;
  amount_cents: number | null;
  is_system_default: boolean;
  is_active: boolean;
  sort_order: number;
  schedule_role: ServiceTemplateScheduleRole;
  default_crew_size: number;
  checklist_items?: ChecklistTemplateItem[];
  consultation_checklist_items?: ChecklistTemplateItem[];
  description?: string | null;
  pricing_method?: 'flat' | 'hourly' | 'per_sqft';
};

export async function ensureTenantJobTypeCatalog(admin: Admin, tenantId: string): Promise<void> {
  const { count } = await admin
    .from('tenant_service_templates')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('kind', 'service_line');

  if ((count ?? 0) > 0) return;

  const rows = DEFAULT_JOB_TYPE_CATALOG.flatMap((definition) =>
    DEFAULT_JOB_TYPE_PROPERTY_KINDS.map((propertyKind) => ({
      tenant_id: tenantId,
      kind: 'service_line' as const,
      name: definition.name,
      service_label: definition.serviceLabel,
      job_type: propertyKind,
      estimated_hours: defaultHoursForJobType(definition, propertyKind),
      is_system_default: true,
      is_active: true,
      sort_order: definition.sortOrder,
      schedule_role: definition.scheduleRole,
      default_crew_size: defaultCrewSizeForJobType(definition),
    })),
  );

  const { error } = await admin.from('tenant_service_templates').insert(rows);
  if (error) {
    console.error('[jobTypeCatalog] seed failed:', error.message);
  }
}

export async function loadJobTypeCatalog(
  admin: Admin,
  tenantId: string,
  options?: { propertyKind?: CustomerPropertyKind | null; activeOnly?: boolean },
): Promise<JobTypeCatalogEntry[]> {
  await ensureTenantJobTypeCatalog(admin, tenantId);

  let query = admin
    .from('tenant_service_templates')
    .select(
      'id, service_label, name, job_type, estimated_hours, amount_cents, is_system_default, is_active, sort_order, schedule_role, default_crew_size, checklist_items, consultation_checklist_items',
    )
    .eq('tenant_id', tenantId)
    .eq('kind', 'service_line')
    .not('job_type', 'is', null)
    .order('sort_order')
    .order('service_label');

  if (options?.activeOnly !== false) {
    query = query.eq('is_active', true);
  }

  if (options?.propertyKind) {
    query = query.eq('job_type', options.propertyKind);
  }

  const { data, error } = await query;
  if (error) {
    console.error('[jobTypeCatalog] load failed:', error.message);
    return [];
  }

  const extras = await loadJobTypeImportExtras(admin, tenantId);

  return (data ?? [])
    .filter((row) => row.job_type && row.estimated_hours != null && row.service_label)
    .map((row) => ({
      id: row.id,
      service_label: row.service_label!,
      name: row.name,
      job_type: row.job_type as CustomerPropertyKind,
      estimated_hours: Number(row.estimated_hours),
      amount_cents: row.amount_cents,
      is_system_default: row.is_system_default ?? false,
      is_active: row.is_active,
      sort_order: row.sort_order,
      schedule_role: (row.schedule_role as ServiceTemplateScheduleRole | null) ?? 'standard',
      default_crew_size:
        row.default_crew_size != null &&
        Number.isInteger(row.default_crew_size) &&
        row.default_crew_size >= 1 &&
        row.default_crew_size <= 8
          ? row.default_crew_size
          : 1,
      checklist_items: parseChecklistTemplateItems(row.checklist_items),
      consultation_checklist_items: parseChecklistTemplateItems(row.consultation_checklist_items),
      description: extras.get(row.id)?.description ?? null,
      pricing_method: extras.get(row.id)?.pricing_method ?? 'flat',
    }));
}

async function loadJobTypeImportExtras(
  admin: Admin,
  tenantId: string,
): Promise<
  Map<string, { description: string | null; pricing_method: 'flat' | 'hourly' | 'per_sqft' }>
> {
  const extras = new Map<
    string,
    { description: string | null; pricing_method: 'flat' | 'hourly' | 'per_sqft' }
  >();
  const { data, error } = await admin
    .from('tenant_service_templates')
    .select('id, description, pricing_method')
    .eq('tenant_id', tenantId)
    .eq('kind', 'service_line');
  if (error) {
    // 0183 adds description. Existing catalog reads keep working before that file is applied.
    return extras;
  }
  for (const row of data ?? []) {
    extras.set(row.id, {
      description: row.description,
      pricing_method: row.pricing_method ?? 'flat',
    });
  }
  return extras;
}

/** One label per job type name. Catalog rows repeat the same name per property kind. */
export function uniqueJobTypeLabels(
  catalog: Pick<JobTypeCatalogEntry, 'service_label'>[],
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const entry of catalog) {
    const label = entry.service_label.trim();
    const key = label.toLowerCase();
    if (!label || seen.has(key)) continue;
    seen.add(key);
    labels.push(label);
  }
  return labels;
}

/**
 * Job type row for the property kind a quote is pricing.
 * Keeps the same service name when the selected location changes kind.
 */
export function jobTypeTemplateForKind(
  catalog: JobTypeCatalogEntry[],
  input: {
    serviceTemplateId?: string | null;
    serviceLabel?: string | null;
    propertyKind: CustomerPropertyKind;
  },
): JobTypeCatalogEntry | null {
  const current = input.serviceTemplateId
    ? (catalog.find((entry) => entry.id === input.serviceTemplateId) ?? null)
    : null;
  if (current?.job_type === input.propertyKind) return current;

  const label = (current?.service_label || input.serviceLabel || '').trim().toLowerCase();
  if (!label) return null;
  return (
    catalog.find(
      (entry) =>
        entry.job_type === input.propertyKind && entry.service_label.trim().toLowerCase() === label,
    ) ?? null
  );
}

export function findCatalogEntry(
  catalog: JobTypeCatalogEntry[],
  input: {
    serviceTemplateId?: string | null;
    serviceLabel?: string | null;
    propertyKind?: CustomerPropertyKind | null;
  },
): JobTypeCatalogEntry | null {
  if (input.serviceTemplateId) {
    const byId = catalog.find((entry) => entry.id === input.serviceTemplateId);
    if (byId) return byId;
  }

  const label = input.serviceLabel?.trim().toLowerCase();
  if (!label) return null;

  const matches = catalog.filter((entry) => entry.service_label.trim().toLowerCase() === label);
  if (matches.length === 0) return null;

  if (input.propertyKind) {
    const byKind = matches.find((entry) => entry.job_type === input.propertyKind);
    if (byKind) return byKind;
  }

  return matches[0] ?? null;
}

function includesPhrase(haystack: string, phrase: string): boolean {
  const index = haystack.indexOf(phrase);
  if (index < 0) return false;
  const before = index === 0 || !/[a-z0-9]/i.test(haystack[index - 1] ?? '');
  const afterIndex = index + phrase.length;
  const after = afterIndex === haystack.length || !/[a-z0-9]/i.test(haystack[afterIndex] ?? '');
  return before && after;
}

/** Exact job type name, or a quote line that contains that name, such as "Initial Deep Cleaning". */
export function matchJobTypeByLabel<T extends { service_label: string }>(
  label: string | null | undefined,
  entries: T[],
): T | null {
  const needle = label?.trim().toLowerCase() ?? '';
  if (!needle) return null;
  const exact = entries.find((entry) => entry.service_label.trim().toLowerCase() === needle);
  if (exact) return exact;
  return (
    entries
      .filter((entry) => {
        const name = entry.service_label.trim().toLowerCase();
        return name.length >= 8 && includesPhrase(needle, name);
      })
      .sort((a, b) => b.service_label.length - a.service_label.length)[0] ?? null
  );
}

export function resolveVisitDurationHours(input: {
  lineEstimatedHours?: number | null;
  catalogEntry?: JobTypeCatalogEntry | null;
  fallbackHours?: number;
}): number {
  if (input.lineEstimatedHours != null && input.lineEstimatedHours > 0) {
    return input.lineEstimatedHours;
  }
  if (input.catalogEntry?.estimated_hours != null && input.catalogEntry.estimated_hours > 0) {
    return input.catalogEntry.estimated_hours;
  }
  return input.fallbackHours ?? 2;
}
