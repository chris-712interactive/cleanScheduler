/** Palette keys stored on tenant_crews.color. SCSS maps these to theme tokens. */
export const SAVED_CREW_COLORS = ['teal', 'amber', 'rose', 'indigo', 'green', 'slate'] as const;

export type SavedCrewColor = (typeof SAVED_CREW_COLORS)[number];

export const SAVED_CREW_COLOR_LABEL: Record<SavedCrewColor, string> = {
  teal: 'Teal',
  amber: 'Amber',
  rose: 'Rose',
  indigo: 'Blue',
  green: 'Green',
  slate: 'Slate',
};

export const SAVED_CREWS_UNAVAILABLE =
  'Saved crews are not ready in this workspace yet. They appear after the database update.';

const CREW_NAME_MAX = 80;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isSavedCrewUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function parseSavedCrewName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length < 1 || name.length > CREW_NAME_MAX) return null;
  return name;
}

export function parseSavedCrewColor(raw: string): SavedCrewColor | null {
  const value = raw.trim().toLowerCase();
  if (!value || value === 'none') return null;
  return (SAVED_CREW_COLORS as readonly string[]).includes(value)
    ? (value as SavedCrewColor)
    : null;
}

export function savedCrewColorIsKnown(raw: string): boolean {
  const value = raw.trim().toLowerCase();
  if (!value || value === 'none') return true;
  return (SAVED_CREW_COLORS as readonly string[]).includes(value);
}

export type SavedCrewMemberRow = {
  userId: string;
  isActive: boolean;
};

/** User ids to copy onto a visit. Inactive members are left off. Order is kept, duplicates dropped. */
export function snapshotCrewAssignees(members: readonly SavedCrewMemberRow[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const member of members) {
    if (!member.isActive) continue;
    const userId = member.userId.trim();
    if (!userId || seen.has(userId)) continue;
    seen.add(userId);
    ids.push(userId);
  }
  return ids;
}

export function visitMatchesSavedCrew(
  assigneeUserIds: readonly string[],
  memberUserIds: readonly string[],
): boolean {
  if (memberUserIds.length === 0) return false;
  const members = new Set(memberUserIds);
  return assigneeUserIds.some((userId) => members.has(userId));
}

export function filterVisitsBySavedCrew<T extends { assigneeUserIds: readonly string[] }>(
  visits: readonly T[],
  memberUserIds: readonly string[] | null,
): T[] {
  if (!memberUserIds) return [...visits];
  return visits.filter((visit) => visitMatchesSavedCrew(visit.assigneeUserIds, memberUserIds));
}

export function isMissingSavedCrewsSchema(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}
