import { normalizePersonName, parseImportedEmployeeIds } from '@/lib/tenant/employeeImport/names';
import type { CleanerMatchKind, CleanerReviewRow } from '@/lib/tenant/employeeImport/types';
import type {
  ExistingEmployeeInvite,
  ExistingEmployeeMember,
  ExistingImportedEmployee,
} from '@/lib/tenant/employeeImport/matchExisting';

export type SavedCrewMatch = {
  id: string;
  name: string;
  memberUserIds: string[];
};

function uniqueBy<T>(rows: T[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    const value = key(row);
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(row);
  }
  return out;
}

export function matchCleanerValue(params: {
  cleanerValue: string;
  importedEmployeeIds: string[];
  members: ExistingEmployeeMember[];
  invites: ExistingEmployeeInvite[];
  roster: ExistingImportedEmployee[];
  crews: SavedCrewMatch[];
  crewsEnabled: boolean;
}): Pick<
  CleanerReviewRow,
  | 'matchKind'
  | 'matchLabel'
  | 'ambiguous'
  | 'candidates'
  | 'resolvedUserIds'
  | 'resolvedRosterIds'
  | 'unresolved'
> {
  const ids = params.importedEmployeeIds.map((id) => id.toLowerCase());
  if (ids.length > 0) {
    const rosterHits = params.roster.filter(
      (row) => row.importedEmployeeId && ids.includes(row.importedEmployeeId.toLowerCase()),
    );
    if (
      rosterHits.length === ids.length &&
      uniqueBy(rosterHits, (row) => row.id).length === ids.length
    ) {
      return resolvedFromRoster(rosterHits, params.members, 'employee_id');
    }
    if (rosterHits.length > ids.length) {
      return ambiguous(
        rosterHits.map((row) => ({
          id: row.id,
          label: `${row.fullName} (${row.email})`,
          kind: 'roster' as const,
        })),
      );
    }
  }

  const email = params.cleanerValue.includes('@') ? params.cleanerValue.trim().toLowerCase() : null;
  if (email) {
    const members = params.members.filter((row) => row.email === email);
    const roster = params.roster.filter((row) => row.email.toLowerCase() === email);
    if (members.length + roster.length > 1) {
      return ambiguous([
        ...members.map((row) => ({
          id: row.userId,
          label: row.displayName || row.email || 'Member',
          kind: 'member' as const,
        })),
        ...roster.map((row) => ({
          id: row.id,
          label: `${row.fullName} (${row.email})`,
          kind: 'roster' as const,
        })),
      ]);
    }
    if (members[0]) return resolvedFromMember(members[0], 'email');
    if (roster[0]) return resolvedFromRoster(roster, params.members, 'email');
  }

  const nameKey = normalizePersonName(params.cleanerValue);
  const memberHits = params.members.filter(
    (row) => row.displayName && normalizePersonName(row.displayName) === nameKey,
  );
  const rosterHits = params.roster.filter((row) => normalizePersonName(row.fullName) === nameKey);
  const inviteHits = params.invites.filter((row) => {
    const roster = params.roster.find((item) => item.inviteToken === row.token);
    return roster ? normalizePersonName(roster.fullName) === nameKey : false;
  });
  const nameCount = uniqueBy(
    [...memberHits.map((row) => row.userId), ...rosterHits.map((row) => row.userId ?? row.id)],
    (value) => value,
  ).length;
  if (nameCount > 1) {
    return ambiguous([
      ...memberHits.map((row) => ({
        id: row.userId,
        label: row.displayName || row.email || 'Member',
        kind: 'member' as const,
      })),
      ...rosterHits.map((row) => ({
        id: row.id,
        label: `${row.fullName} (${row.email})`,
        kind: 'roster' as const,
      })),
    ]);
  }
  if (memberHits[0]) return resolvedFromMember(memberHits[0], 'name');
  if (rosterHits[0]) return resolvedFromRoster(rosterHits, params.members, 'name');
  if (inviteHits[0]) {
    const roster = params.roster.find((row) => row.inviteToken === inviteHits[0]!.token);
    if (roster) return resolvedFromRoster([roster], params.members, 'name');
  }

  if (params.crewsEnabled) {
    const crewHits = params.crews.filter((crew) => normalizePersonName(crew.name) === nameKey);
    if (crewHits.length > 1) {
      return ambiguous(
        crewHits.map((crew) => ({ id: crew.id, label: crew.name, kind: 'crew' as const })),
      );
    }
    if (crewHits[0] && crewHits[0].memberUserIds.length > 0) {
      return {
        matchKind: 'crew',
        matchLabel: crewHits[0].name,
        ambiguous: false,
        candidates: [{ id: crewHits[0].id, label: crewHits[0].name, kind: 'crew' }],
        resolvedUserIds: crewHits[0].memberUserIds,
        resolvedRosterIds: [],
        unresolved: false,
      };
    }
  }

  return {
    matchKind: 'none',
    matchLabel: null,
    ambiguous: false,
    candidates: [],
    resolvedUserIds: [],
    resolvedRosterIds: [],
    unresolved: true,
  };
}

function resolvedFromMember(
  member: ExistingEmployeeMember,
  kind: CleanerMatchKind,
): ReturnType<typeof matchCleanerValue> {
  if (!member.isActive) {
    return {
      matchKind: kind,
      matchLabel: member.displayName,
      ambiguous: false,
      candidates: [],
      resolvedUserIds: [],
      resolvedRosterIds: [],
      unresolved: true,
    };
  }
  return {
    matchKind: kind,
    matchLabel: member.displayName || member.email,
    ambiguous: false,
    candidates: [
      {
        id: member.userId,
        label: member.displayName || member.email || 'Member',
        kind: 'member',
      },
    ],
    resolvedUserIds: [member.userId],
    resolvedRosterIds: [],
    unresolved: false,
  };
}

function resolvedFromRoster(
  roster: ExistingImportedEmployee[],
  members: ExistingEmployeeMember[],
  kind: CleanerMatchKind,
): ReturnType<typeof matchCleanerValue> {
  const userIds: string[] = [];
  const rosterIds: string[] = [];
  for (const row of roster) {
    rosterIds.push(row.id);
    if (row.userId) {
      const member = members.find((item) => item.userId === row.userId);
      if (member?.isActive) userIds.push(member.userId);
    }
  }
  return {
    matchKind: kind,
    matchLabel: roster.map((row) => row.fullName).join(', '),
    ambiguous: false,
    candidates: roster.map((row) => ({
      id: row.id,
      label: `${row.fullName} (${row.email})`,
      kind: 'roster' as const,
    })),
    resolvedUserIds: userIds,
    resolvedRosterIds: rosterIds,
    unresolved: false,
  };
}

function ambiguous(
  candidates: CleanerReviewRow['candidates'],
): ReturnType<typeof matchCleanerValue> {
  return {
    matchKind: 'none',
    matchLabel: null,
    ambiguous: true,
    candidates,
    resolvedUserIds: [],
    resolvedRosterIds: [],
    unresolved: true,
  };
}

export function parseCleanerIdsFromValue(value: string | null | undefined): string[] {
  return parseImportedEmployeeIds(value);
}
