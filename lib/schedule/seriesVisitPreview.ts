import { formatDateTimeInTimeZone, formatUpcomingVisitDate } from '@/lib/datetime/formatInTimeZone';
import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';
import { seriesOccurrenceStarts, zonedCivil } from '@/lib/schedule/recurringSeriesSplit';

/** The office preview is the next 60 days on the workspace clock. */
export const SERIES_PREVIEW_DAYS = 60;

/** Materializer horizon cap. Overlap checks never look past this. */
export const SERIES_SLOT_HORIZON_CAP_DAYS = 120;

export type SeriesPreviewVisit = {
  startsAt: string;
  endsAt: string;
  dateLabel: string;
  timeLabel: string;
  cleanerName: string;
};

export type SeriesOccurrence = {
  startsAt: string;
  endsAt: string;
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Start of today through the same instant `days` later, in the workspace timezone.
 * The materializer expands with `seriesOccurrenceStarts` in that timezone. This
 * window is the same clock, measured from local midnight rather than UTC midnight.
 */
export function workspaceSeriesWindow(
  now: Date,
  timeZone: string,
  days: number,
): { from: Date; until: Date } {
  const span = Math.min(SERIES_SLOT_HORIZON_CAP_DAYS, Math.max(1, Math.trunc(days)));
  const civil = zonedCivil(now.toISOString(), timeZone);
  const fromIso = civil
    ? parseTenantDatetimeLocalToIso(
        `${civil.year}-${pad(civil.month)}-${pad(civil.day)}T00:00`,
        timeZone,
      )
    : null;
  const from = fromIso ? new Date(fromIso) : new Date(now.getTime());
  const until = new Date(from.getTime() + span * 86_400_000);
  return { from, until };
}

function skipInstants(skips: readonly string[]): Set<number> {
  const instants = new Set<number>();
  for (const iso of skips) {
    const ms = new Date(iso).getTime();
    if (Number.isFinite(ms)) instants.add(ms);
  }
  return instants;
}

/**
 * Occurrences the materializer would place in the window, minus skips.
 * Expansion is `seriesOccurrenceStarts` on the workspace clock.
 */
export function seriesOccurrencesInWindow(params: {
  rruleDefinition: string;
  anchorStartsAt: string;
  durationMinutes: number;
  timeZone: string;
  now?: Date;
  days?: number;
  skipStartsAt?: readonly string[];
}): SeriesOccurrence[] {
  const now = params.now ?? new Date();
  const days = params.days ?? SERIES_PREVIEW_DAYS;
  const { from, until } = workspaceSeriesWindow(now, params.timeZone, days);
  const durationMs = Math.max(1, params.durationMinutes) * 60_000;
  const skipped = skipInstants(params.skipStartsAt ?? []);
  const starts = seriesOccurrenceStarts({
    rruleDefinition: params.rruleDefinition,
    anchorStartsAt: params.anchorStartsAt,
    from,
    until,
    timeZone: params.timeZone,
  });
  const rows: SeriesOccurrence[] = [];
  for (const startsAt of starts) {
    const ms = new Date(startsAt).getTime();
    if (!Number.isFinite(ms) || ms < from.getTime() || ms >= until.getTime()) continue;
    if (skipped.has(ms)) continue;
    rows.push({
      startsAt,
      endsAt: new Date(ms + durationMs).toISOString(),
    });
  }
  return rows;
}

export function seriesPreviewCleanerName(name: string | null | undefined): string {
  const trimmed = name?.trim() ?? '';
  return trimmed || 'Unassigned';
}

export function labelSeriesPreviewVisits(params: {
  occurrences: readonly SeriesOccurrence[];
  timeZone: string;
  cleanerName: string;
}): SeriesPreviewVisit[] {
  const cleanerName = seriesPreviewCleanerName(params.cleanerName);
  return params.occurrences.map((occurrence) => {
    const start = formatDateTimeInTimeZone(occurrence.startsAt, params.timeZone, {
      hour: 'numeric',
      minute: '2-digit',
    });
    const end = formatDateTimeInTimeZone(occurrence.endsAt, params.timeZone, {
      hour: 'numeric',
      minute: '2-digit',
    });
    return {
      startsAt: occurrence.startsAt,
      endsAt: occurrence.endsAt,
      dateLabel: formatUpcomingVisitDate(occurrence.startsAt, params.timeZone),
      timeLabel: end === '—' ? start : `${start} – ${end}`,
      cleanerName,
    };
  });
}

export function previewSeriesVisits(params: {
  rruleDefinition: string;
  anchorStartsAt: string;
  durationMinutes: number;
  timeZone: string;
  cleanerName: string;
  now?: Date;
  skipStartsAt?: readonly string[];
}): SeriesPreviewVisit[] {
  return labelSeriesPreviewVisits({
    occurrences: seriesOccurrencesInWindow({
      rruleDefinition: params.rruleDefinition,
      anchorStartsAt: params.anchorStartsAt,
      durationMinutes: params.durationMinutes,
      timeZone: params.timeZone,
      now: params.now,
      days: SERIES_PREVIEW_DAYS,
      skipStartsAt: params.skipStartsAt,
    }),
    timeZone: params.timeZone,
    cleanerName: params.cleanerName,
  });
}
