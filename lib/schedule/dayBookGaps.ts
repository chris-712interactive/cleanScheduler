import { formatDriveDuration } from '@/lib/routing/panelCopy';

export type DayBookVisitInput = {
  id: string;
  label: string;
  startsAt: string;
  endsAt: string;
  status: string;
  assigneeUserIds: readonly string[];
};

export type DayBookGap = {
  fromId: string;
  toId: string;
  /** Null when no stored or engine drive time exists for this pair. */
  driveSeconds: number | null;
};

export function driveGapKey(fromId: string, toId: string): string {
  return `${fromId}\0${toId}`;
}

/**
 * Non-canceled visits for the crew being scheduled, in start order.
 * An empty crew list is the whole day. The visit being moved is left out.
 */
export function selectDayBookVisits(
  visits: readonly DayBookVisitInput[],
  options: { crewUserIds?: readonly string[]; excludeVisitId?: string | null } = {},
): DayBookVisitInput[] {
  const crew = new Set((options.crewUserIds ?? []).map((id) => id.trim()).filter(Boolean));
  const exclude = options.excludeVisitId?.trim() ?? '';
  return visits
    .filter((visit) => visit.status !== 'cancelled')
    .filter((visit) => visit.id !== exclude)
    .filter((visit) => crew.size === 0 || visit.assigneeUserIds.some((userId) => crew.has(userId)))
    .slice()
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
}

/**
 * One gap between each consecutive pair. A missing, blank, or negative
 * stored value stays unknown. Zero seconds is a real drive time.
 */
export function gapsBetweenBookedVisits(
  orderedIds: readonly string[],
  driveSecondsByPair: ReadonlyMap<string, number | null>,
): DayBookGap[] {
  const gaps: DayBookGap[] = [];
  for (let index = 0; index < orderedIds.length - 1; index += 1) {
    const fromId = orderedIds[index];
    const toId = orderedIds[index + 1];
    if (!fromId || !toId) continue;
    const stored = driveSecondsByPair.get(driveGapKey(fromId, toId));
    const driveSeconds =
      typeof stored === 'number' && Number.isFinite(stored) && stored >= 0
        ? Math.round(stored)
        : null;
    gaps.push({ fromId, toId, driveSeconds });
  }
  return gaps;
}

export function driveGapLabel(driveSeconds: number | null): string {
  if (driveSeconds == null) return 'Drive time unknown';
  return `${formatDriveDuration(driveSeconds)} drive`;
}
