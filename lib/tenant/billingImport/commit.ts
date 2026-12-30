import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import { invoiceLineItems } from '@/lib/tenant/billingImport/status';
import {
  BILLING_IMPORT_MIGRATION_MESSAGE,
  isMissingBillingImportSchema,
} from '@/lib/tenant/billingImport/schema';
import {
  BILLING_IMPORT_BATCH_SIZE,
  type BillingImportDisposition,
  type BillingImportIssue,
  type BillingImportKind,
  type BillingImportSource,
} from '@/lib/tenant/billingImport/types';

type Admin = SupabaseClient<Database>;

export async function commitBillingImport(params: {
  admin: Admin;
  tenantId: string;
  actorUserId: string;
  kind: BillingImportKind;
  source: BillingImportSource;
  dispositions: BillingImportDisposition[];
}): Promise<{
  created: number;
  skipped: number;
  issues: BillingImportIssue[];
  error?: string;
}> {
  const issues: BillingImportIssue[] = [];
  const rows = [];
  for (const row of params.dispositions) {
    if (row.action !== 'create' || !row.draft.selected) {
      issues.push({
        sourceRow: row.draft.sourceRow,
        name: row.draft.importedId ?? row.draft.title,
        reason: row.skipReason ?? row.draft.error ?? 'Skipped',
      });
      continue;
    }
    rows.push({
      source_row: String(row.draft.sourceRow),
      imported_id: row.draft.importedId,
      customer_id: row.matchedCustomerId,
      property_id: row.matchedPropertyId,
      title: row.draft.title || (params.kind === 'quote' ? 'Imported quote' : 'Imported invoice'),
      status: row.importStatus,
      amount_cents: row.draft.totalCents,
      paid_cents: row.paidCents ?? 0,
      due_date: row.draft.dueDate,
      valid_until: row.draft.validUntil,
      created_at: row.draft.createdAt,
      tax_cents: row.draft.taxCents,
      discount_cents: row.draft.discountCents,
      line_label:
        row.draft.title || (params.kind === 'quote' ? 'Imported quote' : 'Imported invoice'),
      line_items:
        params.kind === 'invoice'
          ? invoiceLineItems({
              title: row.draft.title,
              totalCents: row.draft.totalCents ?? 0,
              taxCents: row.draft.taxCents,
              discountCents: row.draft.discountCents,
            })
          : null,
    });
  }

  if (rows.length === 0) {
    return { created: 0, skipped: issues.length, issues };
  }

  let created = 0;
  for (let index = 0; index < rows.length; index += BILLING_IMPORT_BATCH_SIZE) {
    const batch = rows.slice(index, index + BILLING_IMPORT_BATCH_SIZE);
    const { data, error } = await params.admin.rpc('import_tenant_quotes_invoices', {
      p_tenant_id: params.tenantId,
      p_kind: params.kind,
      p_source: params.source,
      p_actor: params.actorUserId,
      p_rows: batch as unknown as Json,
    });
    if (error) {
      if (isMissingBillingImportSchema(error)) {
        return {
          created,
          skipped: issues.length,
          issues,
          error: BILLING_IMPORT_MIGRATION_MESSAGE,
        };
      }
      return {
        created,
        skipped: issues.length,
        issues,
        error:
          created > 0
            ? `${error.message} ${created} documents were saved. Upload the same file again to continue.`
            : error.message,
      };
    }
    const payload = (data ?? {}) as {
      created?: number;
      rows?: Array<{ source_row?: string; status?: string; reason?: string }>;
    };
    created += payload.created ?? 0;
    for (const result of payload.rows ?? []) {
      if (result.status === 'skipped' || result.status === 'error') {
        const sourceRow = result.source_row ? Number(result.source_row) : null;
        const draft = params.dispositions.find((row) => row.draft.sourceRow === sourceRow);
        issues.push({
          sourceRow: Number.isFinite(sourceRow) ? sourceRow : null,
          name: draft?.draft.importedId ?? draft?.draft.title ?? '',
          reason: result.reason ?? 'Skipped',
        });
      }
    }
  }

  return { created, skipped: issues.length, issues };
}
