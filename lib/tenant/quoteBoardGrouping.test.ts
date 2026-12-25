import { describe, expect, it } from 'vitest';
import type { QuoteListEmbedRow } from '@/lib/tenant/quoteEmbedTypes';
import type { QuotePipelineStage } from '@/lib/tenant/quotePipelineStages';
import { groupQuotesByStage, quoteIsExpiredForBoard } from '@/lib/tenant/quoteBoardGrouping';

const NOW = new Date('2026-12-25T12:00:00.000Z');

function stage(
  id: string,
  name: string,
  system_status: QuotePipelineStage['system_status'],
): QuotePipelineStage {
  return {
    id,
    tenant_id: 'tenant-1',
    name,
    sort_order: 0,
    is_hidden: false,
    is_system: true,
    system_status,
    on_enter_status: system_status,
  };
}

function quote(
  overrides: Partial<QuoteListEmbedRow> & Pick<QuoteListEmbedRow, 'id' | 'status'>,
): QuoteListEmbedRow {
  return {
    title: 'Office clean',
    amount_cents: 12000,
    currency: 'usd',
    created_at: '2026-12-01T00:00:00.000Z',
    customer_id: 'customer-1',
    property_id: null,
    quote_group_id: 'group-1',
    version_number: 1,
    is_locked: false,
    superseded_by_quote_id: null,
    pipeline_stage_id: 'stage-sent',
    valid_until: '2026-12-31T00:00:00.000Z',
    customers: null,
    tenant_customer_properties: null,
    ...overrides,
  };
}

const stages = [
  stage('stage-draft', 'Draft', 'draft'),
  stage('stage-sent', 'Sent', 'sent'),
  stage('stage-accepted', 'Accepted', 'accepted'),
  stage('stage-declined', 'Declined', 'declined'),
  stage('stage-expired', 'Expired', 'expired'),
];

describe('groupQuotesByStage', () => {
  it('places a sent quote past valid_until in Expired, not Sent', () => {
    const expiredSent = quote({
      id: 'quote-expired-sent',
      status: 'sent',
      pipeline_stage_id: 'stage-sent',
      valid_until: '2026-12-24T23:59:59.000Z',
    });
    const stillOpen = quote({
      id: 'quote-open-sent',
      status: 'sent',
      pipeline_stage_id: 'stage-sent',
      valid_until: '2026-12-26T00:00:00.000Z',
    });

    expect(quoteIsExpiredForBoard(expiredSent, NOW)).toBe(true);
    const grouped = groupQuotesByStage([expiredSent, stillOpen], stages, NOW);

    expect(grouped['stage-expired']?.map((row) => row.id)).toEqual(['quote-expired-sent']);
    expect(grouped['stage-sent']?.map((row) => row.id)).toEqual(['quote-open-sent']);
  });

  it('places a stored expired quote in Expired even when the stage is still Sent', () => {
    const storedExpired = quote({
      id: 'quote-stored-expired',
      status: 'expired',
      pipeline_stage_id: 'stage-sent',
      valid_until: '2026-12-20T00:00:00.000Z',
    });

    const grouped = groupQuotesByStage([storedExpired], stages, NOW);
    expect(grouped['stage-expired']?.map((row) => row.id)).toEqual(['quote-stored-expired']);
    expect(grouped['stage-sent']).toEqual([]);
  });
});
