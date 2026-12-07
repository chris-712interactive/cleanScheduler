import {
  SERIES_PREVIEW_DAYS,
  SERIES_SLOT_HORIZON_CAP_DAYS,
  seriesOccurrencesInWindow,
  type SeriesOccurrence,
} from '@/lib/schedule/seriesVisitPreview';

export type SeriesSlotRule = {
  id: string;
  title: string;
  rruleDefinition: string;
  anchorStartsAt: string;
  durationMinutes: number;
  horizonDays?: number | null;
  skipStartsAt?: readonly string[];
};

export type SeriesSlotConflict = {
  ruleId: string;
  title: string;
};

function intervalsOverlap(left: SeriesOccurrence, right: SeriesOccurrence): boolean {
  const start = new Date(left.startsAt).getTime();
  const end = new Date(left.endsAt).getTime();
  const otherStart = new Date(right.startsAt).getTime();
  const otherEnd = new Date(right.endsAt).getTime();
  if (![start, end, otherStart, otherEnd].every((value) => Number.isFinite(value))) return false;
  return start < otherEnd && otherStart < end;
}

export function seriesOverlapHorizonDays(
  candidate: Pick<SeriesSlotRule, 'horizonDays'>,
  other: Pick<SeriesSlotRule, 'horizonDays'>,
): number {
  const days = Math.max(
    SERIES_PREVIEW_DAYS,
    candidate.horizonDays ?? SERIES_PREVIEW_DAYS,
    other.horizonDays ?? SERIES_PREVIEW_DAYS,
  );
  return Math.min(SERIES_SLOT_HORIZON_CAP_DAYS, Math.max(SERIES_PREVIEW_DAYS, days));
}

/**
 * The first other active series whose occurrence overlaps the candidate in time.
 * Back-to-back visits (one ends when the next starts) do not overlap.
 * The window is at least 60 days and at most each series horizon, capped at 120,
 * on the workspace clock, using the materializer expansion.
 */
export function findSeriesSlotConflict(params: {
  candidate: SeriesSlotRule;
  others: readonly SeriesSlotRule[];
  timeZone: string;
  now?: Date;
}): SeriesSlotConflict | null {
  const now = params.now ?? new Date();
  for (const other of params.others) {
    if (other.id === params.candidate.id) continue;
    const days = seriesOverlapHorizonDays(params.candidate, other);
    const candidateOccurrences = seriesOccurrencesInWindow({
      rruleDefinition: params.candidate.rruleDefinition,
      anchorStartsAt: params.candidate.anchorStartsAt,
      durationMinutes: params.candidate.durationMinutes,
      timeZone: params.timeZone,
      now,
      days,
      skipStartsAt: params.candidate.skipStartsAt,
    });
    const otherOccurrences = seriesOccurrencesInWindow({
      rruleDefinition: other.rruleDefinition,
      anchorStartsAt: other.anchorStartsAt,
      durationMinutes: other.durationMinutes,
      timeZone: params.timeZone,
      now,
      days,
      skipStartsAt: other.skipStartsAt,
    });
    for (const left of candidateOccurrences) {
      for (const right of otherOccurrences) {
        if (intervalsOverlap(left, right)) {
          return { ruleId: other.id, title: other.title.trim() || 'Untitled series' };
        }
      }
    }
  }
  return null;
}

export function seriesSlotConflictMessage(title: string): string {
  const name = title.trim() || 'Untitled series';
  return `This client already has an active series "${name}" with a visit in the same time slot. Change the time or cancel that series first.`;
}
