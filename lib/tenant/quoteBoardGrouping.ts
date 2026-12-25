import type { QuoteListEmbedRow } from '@/lib/tenant/quoteEmbedTypes';
import type { QuotePipelineStage } from '@/lib/tenant/quotePipelineStages';

export function quoteIsExpiredForBoard(
  quote: Pick<QuoteListEmbedRow, 'status' | 'valid_until'>,
  now: Date = new Date(),
): boolean {
  if (quote.status === 'expired') return true;
  if (quote.status !== 'sent' || !quote.valid_until) return false;
  const expiresAt = new Date(quote.valid_until).getTime();
  return Number.isFinite(expiresAt) && expiresAt < now.getTime();
}

export function quoteBoardDisplayStatus(
  quote: Pick<QuoteListEmbedRow, 'status' | 'valid_until'>,
  now: Date = new Date(),
): QuoteListEmbedRow['status'] {
  return quoteIsExpiredForBoard(quote, now) ? 'expired' : quote.status;
}

function sortInColumn(a: QuoteListEmbedRow, b: QuoteListEmbedRow): number {
  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
}

export function groupQuotesByStage(
  quotes: QuoteListEmbedRow[],
  stages: QuotePipelineStage[],
  now: Date = new Date(),
): Record<string, QuoteListEmbedRow[]> {
  const map: Record<string, QuoteListEmbedRow[]> = {};
  for (const stage of stages) {
    map[stage.id] = [];
  }
  const fallbackStageId = stages[0]?.id;
  const expiredStageId = stages.find((stage) => stage.system_status === 'expired')?.id;
  for (const quote of quotes) {
    const stageId =
      quoteIsExpiredForBoard(quote, now) && expiredStageId && map[expiredStageId]
        ? expiredStageId
        : quote.pipeline_stage_id && map[quote.pipeline_stage_id]
          ? quote.pipeline_stage_id
          : fallbackStageId;
    if (stageId && map[stageId]) map[stageId].push(quote);
  }
  for (const stage of stages) {
    map[stage.id]?.sort(sortInColumn);
  }
  return map;
}
