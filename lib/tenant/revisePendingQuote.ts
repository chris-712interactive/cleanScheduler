import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import { resolvePipelineStageIdForStatus } from '@/lib/tenant/quotePipelineStages';
import {
  nextQuoteVersionNumber,
  PENDING_QUOTE_VERSION_REASON,
} from '@/lib/tenant/pendingQuoteRevision';

type Admin = SupabaseClient<Database>;
type QuoteStatus = Database['public']['Enums']['quote_status'];

export type PendingQuoteRevisionInsert = {
  tenantId: string;
  priorQuoteId: string;
  quoteGroupId: string;
  currentVersion: number;
  customerId: string;
  propertyId: string | null;
  title: string;
  status: QuoteStatus;
  amountCents: number | null;
  currency: string;
  notes: string | null;
  validUntil: string | null;
  taxMode: Database['public']['Enums']['quote_tax_mode'];
  taxRateBps: number;
  quoteDiscountKind: Database['public']['Enums']['quote_discount_kind'];
  quoteDiscountValue: number;
  jobType: Database['public']['Enums']['customer_property_kind'] | null;
  scopeSnapshot: Json;
  propertySnapshot: Json;
  internalNotes: string | null;
  requiredCrewSize: number;
};

export async function loadTopQuoteVersionNumber(
  admin: Admin,
  tenantId: string,
  quoteGroupId: string,
): Promise<number | null> {
  const { data } = await admin
    .from('tenant_quotes')
    .select('version_number')
    .eq('tenant_id', tenantId)
    .eq('quote_group_id', quoteGroupId)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.version_number ?? null;
}

export async function insertPendingQuoteRevision(
  admin: Admin,
  input: PendingQuoteRevisionInsert,
): Promise<{ ok: true; quoteId: string; versionNumber: number } | { ok: false; error: string }> {
  const topVersion = await loadTopQuoteVersionNumber(admin, input.tenantId, input.quoteGroupId);
  const versionNumber = nextQuoteVersionNumber(input.currentVersion, topVersion);
  const stageId = await resolvePipelineStageIdForStatus(admin, input.tenantId, input.status);
  if (!stageId) {
    return { ok: false, error: 'Quote pipeline is not configured for this workspace.' };
  }

  const inserted = await admin
    .from('tenant_quotes')
    .insert({
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      property_id: input.propertyId,
      title: input.title,
      status: input.status,
      pipeline_stage_id: stageId,
      amount_cents: input.amountCents,
      currency: input.currency,
      notes: input.notes,
      valid_until: input.validUntil,
      tax_mode: input.taxMode,
      tax_rate_bps: input.taxRateBps,
      quote_discount_kind: input.quoteDiscountKind,
      quote_discount_value: input.quoteDiscountValue,
      job_type: input.jobType,
      scope_snapshot: input.scopeSnapshot,
      property_snapshot: input.propertySnapshot,
      internal_notes: input.internalNotes,
      required_crew_size: input.requiredCrewSize,
      quote_group_id: input.quoteGroupId,
      version_number: versionNumber,
      supersedes_quote_id: input.priorQuoteId,
      version_reason: PENDING_QUOTE_VERSION_REASON,
    })
    .select('id')
    .single();

  if (inserted.error || !inserted.data?.id) {
    const message = inserted.error?.message ?? 'Could not create the updated quote version.';
    if (message.toLowerCase().includes('tenant_quotes_quote_group_version_uidx')) {
      return {
        ok: false,
        error: 'This quote was updated by someone else. Reload and save again.',
      };
    }
    return { ok: false, error: message };
  }

  return { ok: true, quoteId: inserted.data.id, versionNumber };
}

export async function markQuoteSuperseded(
  admin: Admin,
  input: { tenantId: string; priorQuoteId: string; newQuoteId: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const updated = await admin
    .from('tenant_quotes')
    .update({ superseded_by_quote_id: input.newQuoteId })
    .eq('id', input.priorQuoteId)
    .eq('tenant_id', input.tenantId)
    .is('superseded_by_quote_id', null)
    .select('id')
    .maybeSingle();

  if (updated.error) {
    return { ok: false, error: updated.error.message };
  }
  if (!updated.data?.id) {
    return {
      ok: false,
      error: 'This quote was already replaced by a newer version. Reload the quotes board.',
    };
  }
  return { ok: true };
}

export async function deleteQuoteRevision(
  admin: Admin,
  tenantId: string,
  quoteId: string,
): Promise<void> {
  await admin.from('tenant_quote_line_items').delete().eq('quote_id', quoteId);
  await admin.from('tenant_quotes').delete().eq('id', quoteId).eq('tenant_id', tenantId);
}
