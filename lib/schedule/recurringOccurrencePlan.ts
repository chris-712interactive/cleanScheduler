import { seriesOccurrenceStarts, zonedCivil } from '@/lib/schedule/recurringSeriesSplit';

const PAIR_PAD_MS = 36 * 60 * 60 * 1000;

function instantMs(iso: string): number | null {
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function localDateKey(iso: string, timeZone: string): string | null {
  const civil = zonedCivil(iso, timeZone);
  if (!civil) return null;
  const month = String(civil.month).padStart(2, '0');
  const day = String(civil.day).padStart(2, '0');
  return `${civil.year}-${month}-${day}`;
}

/**
 * Wall-clock occurrences to insert.
 *
 * A visit or skip saved on the pre-DST UTC grid still covers the matching
 * wall-clock occurrence. The match is the same occurrence index from the
 * anchor, or the same local calendar date when that legacy instant is unique
 * that day. Existing rows are not rewritten.
 */
export function recurringOccurrencesToInsert(params: {
  rruleDefinition: string;
  anchorStartsAt: string;
  timeZone: string;
  from: Date;
  until: Date;
  existingStartsAt: readonly string[];
  skippedStartsAt: readonly string[];
}): { insertStartsAt: string[]; skippedDuplicates: number } {
  const anchorMs = instantMs(params.anchorStartsAt);
  if (anchorMs == null) return { insertStartsAt: [], skippedDuplicates: 0 };
  const timeZone = params.timeZone.trim() || 'UTC';
  const spanFrom = new Date(anchorMs - 1000);
  const spanUntil = new Date(params.until.getTime() + PAIR_PAD_MS);
  const wallAll = seriesOccurrenceStarts({
    rruleDefinition: params.rruleDefinition,
    anchorStartsAt: params.anchorStartsAt,
    from: spanFrom,
    until: spanUntil,
    timeZone,
  });
  const legacyAll = seriesOccurrenceStarts({
    rruleDefinition: params.rruleDefinition,
    anchorStartsAt: params.anchorStartsAt,
    from: spanFrom,
    until: spanUntil,
  });

  const legacyByWall = new Map<string, string>();
  const pairCount = Math.min(wallAll.length, legacyAll.length);
  for (let index = 0; index < pairCount; index += 1) {
    const wallIso = wallAll[index];
    const legacyIso = legacyAll[index];
    if (wallIso && legacyIso) legacyByWall.set(wallIso, legacyIso);
  }

  const legacyOnDate = new Map<string, string[]>();
  for (const iso of legacyAll) {
    const key = localDateKey(iso, timeZone);
    if (!key) continue;
    const bucket = legacyOnDate.get(key);
    if (bucket) bucket.push(iso);
    else legacyOnDate.set(key, [iso]);
  }

  const handled = new Set<number>();
  for (const iso of [...params.existingStartsAt, ...params.skippedStartsAt]) {
    const ms = instantMs(iso);
    if (ms != null) handled.add(ms);
  }

  const insertStartsAt: string[] = [];
  let skippedDuplicates = 0;
  for (const startsAt of wallAll) {
    const ms = instantMs(startsAt);
    if (ms == null || ms < anchorMs || ms < params.from.getTime() || ms > params.until.getTime()) {
      continue;
    }
    const covered = new Set<number>([ms]);
    const indexed = legacyByWall.get(startsAt);
    const indexedMs = indexed ? instantMs(indexed) : null;
    if (indexedMs != null) covered.add(indexedMs);
    const sameDay = localDateKey(startsAt, timeZone);
    const legacySameDay = sameDay ? legacyOnDate.get(sameDay) : undefined;
    if (legacySameDay?.length === 1) {
      const dayMs = instantMs(legacySameDay[0] ?? '');
      if (dayMs != null) covered.add(dayMs);
    }
    let blocked = false;
    for (const instant of covered) {
      if (handled.has(instant)) {
        blocked = true;
        break;
      }
    }
    if (blocked) {
      skippedDuplicates += 1;
      continue;
    }
    insertStartsAt.push(startsAt);
    handled.add(ms);
  }

  return { insertStartsAt, skippedDuplicates };
}
