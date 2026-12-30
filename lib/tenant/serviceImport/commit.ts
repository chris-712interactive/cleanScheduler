import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import {
  isMissingServiceImportSchema,
  SERVICE_IMPORT_MIGRATION_MESSAGE,
} from '@/lib/tenant/serviceImport/schema';
import type {
  ServiceImportDisposition,
  ServiceImportIssue,
  ServiceImportSource,
} from '@/lib/tenant/serviceImport/types';

type Admin = SupabaseClient<Database>;

export async function commitServiceImport(params: {
  admin: Admin;
  tenantId: string;
  source: ServiceImportSource;
  allowCustom: boolean;
  dispositions: ServiceImportDisposition[];
}): Promise<{
  createdJobTypes: number;
  createdOffers: number;
  linked: number;
  skipped: number;
  issues: ServiceImportIssue[];
  error?: string;
}> {
  const issues: ServiceImportIssue[] = [];
  const rows = [];
  for (const row of params.dispositions) {
    if (row.action === 'skip' || !row.draft.selected) {
      issues.push({
        sourceRow: row.draft.sourceRow,
        name: row.draft.name,
        reason: row.skipReason ?? row.draft.error ?? 'Skipped',
      });
      continue;
    }
    rows.push({
      source_row: row.draft.sourceRow,
      name: row.draft.name,
      imported_id: row.draft.importedId,
      description: row.draft.description,
      job_type: row.draft.propertyKind,
      duration_minutes: row.draft.durationMinutes,
      crew_size: row.draft.crewSize,
      pricing_method: row.draft.pricingMethod,
      amount_cents: row.draft.amountCents,
      per_sqft_cents: row.draft.perSqftCents,
      per_bedroom_cents: row.draft.perBedroomCents,
      per_bathroom_cents: row.draft.perBathroomCents,
      frequency: row.draft.frequency,
      create_offer: row.createOffer,
    });
  }

  if (rows.length === 0) {
    return {
      createdJobTypes: 0,
      createdOffers: 0,
      linked: 0,
      skipped: issues.length,
      issues,
    };
  }

  const { data, error } = await params.admin.rpc('import_tenant_services', {
    p_tenant_id: params.tenantId,
    p_source: params.source,
    p_allow_custom: params.allowCustom,
    p_rows: rows as unknown as Json,
  });

  if (error) {
    if (isMissingServiceImportSchema(error)) {
      return {
        createdJobTypes: 0,
        createdOffers: 0,
        linked: 0,
        skipped: 0,
        issues,
        error: SERVICE_IMPORT_MIGRATION_MESSAGE,
      };
    }
    return {
      createdJobTypes: 0,
      createdOffers: 0,
      linked: 0,
      skipped: 0,
      issues,
      error: error.message,
    };
  }

  const payload = (data ?? {}) as {
    created_job_types?: number;
    created_offers?: number;
    linked?: number;
    skipped?: number;
    rows?: Array<{ source_row?: string; status?: string; reason?: string }>;
  };

  for (const result of payload.rows ?? []) {
    if (result.status === 'skipped' || result.status === 'error') {
      const sourceRow = result.source_row ? Number(result.source_row) : null;
      const draft = params.dispositions.find((row) => row.draft.sourceRow === sourceRow);
      issues.push({
        sourceRow: Number.isFinite(sourceRow) ? sourceRow : null,
        name: draft?.draft.name ?? '',
        reason: result.reason ?? 'Skipped',
      });
    }
  }

  return {
    createdJobTypes: payload.created_job_types ?? 0,
    createdOffers: payload.created_offers ?? 0,
    linked: payload.linked ?? 0,
    skipped:
      (payload.skipped ?? 0) +
      issues.filter((issue) => issue.reason === 'Unchecked in preview.').length,
    issues,
  };
}
