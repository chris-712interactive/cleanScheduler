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

type PersonHit = {
  key: string;
  id: string;
  label: string;
  kind: 'member' | 'roster';
  userId: string | null;
  rosterId: string | null;
  active: boolean;
};

function uniquePeople(hits: PersonHit[]): PersonHit[] {
  const seen = new Set<string>();
  const out: PersonHit[] = [];
  for (const hit of hits) {
    if (seen.has(hit.key)) continue;
    seen.add(hit.key);
    out.push(hit);
  }
  return out;
}

function memberHit(member: ExistingEmployeeMember): PersonHit {
  return {
    key: member.userId,
    id: member.userId,
    label: member.displayName || member.email || 'Member',
    kind: 'member',
    userId: member.userId,
    rosterId: null,
    active: member.isActive,
  };
}

function rosterHit(row: ExistingImportedEmployee, members: ExistingEmployeeMember[]): PersonHit {
  const member = row.userId ? members.find((item) => item.userId === row.userId) : undefined;
  return {
    key: row.userId ?? `roster:${row.id}`,
    id: row.userId ?? row.id,
    label: `${row.fullName} (${row.email})`,
    kind: row.userId ? 'member' : 'roster',
    userId: row.userId,
    rosterId: row.id,
    active: member ? member.isActive : !row.userId,
  };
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
    const rosterHits = uniquePeople(
      params.roster
        .filter(
          (row) => row.importedEmployeeId && ids.includes(row.importedEmployeeId.toLowerCase()),
        )
        .map((row) => rosterHit(row, params.members)),
    );
    if (rosterHits.length === ids.length) {
      return resolvedFromPeople(rosterHits, 'employee_id');
    }
    if (rosterHits.length > ids.length) {
      return ambiguous(rosterHits);
    }
  }

  const email = params.cleanerValue.includes('@') ? params.cleanerValue.trim().toLowerCase() : null;
  if (email) {
    const people = uniquePeople([
      ...params.members.filter((row) => row.email === email).map(memberHit),
      ...params.roster
        .filter((row) => row.email.toLowerCase() === email)
        .map((row) => rosterHit(row, params.members)),
    ]);
    if (people.length > 1) return ambiguous(people);
    if (people[0]) return resolvedFromPeople(people, 'email');
  }

  const nameKey = normalizePersonName(params.cleanerValue);
  const people = uniquePeople([
    ...params.members
      .filter((row) => row.displayName && normalizePersonName(row.displayName) === nameKey)
      .map(memberHit),
    ...params.roster
      .filter((row) => normalizePersonName(row.fullName) === nameKey)
      .map((row) => rosterHit(row, params.members)),
    ...params.invites.flatMap((invite) => {
      const roster = params.roster.find((item) => item.inviteToken === invite.token);
      return roster && normalizePersonName(roster.fullName) === nameKey
        ? [rosterHit(roster, params.members)]
        : [];
    }),
  ]);
  if (people.length > 1) return ambiguous(people);
  if (people[0]) return resolvedFromPeople(people, 'name');

  if (params.crewsEnabled) {
    const crewHits = params.crews.filter((crew) => normalizePersonName(crew.name) === nameKey);
    if (crewHits.length > 1) {
      return ambiguous(
        crewHits.map((crew) => ({
          key: crew.id,
          id: crew.id,
          label: crew.name,
          kind: 'member' as const,
          userId: null,
          rosterId: null,
          active: true,
        })),
        'crew',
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

function resolvedFromPeople(
  people: PersonHit[],
  kind: CleanerMatchKind,
): ReturnType<typeof matchCleanerValue> {
  const userIds = people
    .filter((person) => person.userId && person.active)
    .map((person) => person.userId!);
  const rosterIds = people.filter((person) => person.rosterId).map((person) => person.rosterId!);
  const waiting = people.some((person) => person.rosterId && !person.userId);
  if (userIds.length === 0 && !waiting) {
    return {
      matchKind: kind,
      matchLabel: people.map((person) => person.label).join(', '),
      ambiguous: false,
      candidates: [],
      resolvedUserIds: [],
      resolvedRosterIds: [],
      unresolved: true,
    };
  }
  return {
    matchKind: kind,
    matchLabel: people.map((person) => person.label).join(', '),
    ambiguous: false,
    candidates: people.map((person) => ({
      id: person.id,
      label: person.label,
      kind: person.kind,
    })),
    resolvedUserIds: userIds,
    resolvedRosterIds: rosterIds,
    unresolved: false,
  };
}

function ambiguous(
  people: PersonHit[],
  kind: 'crew' | 'person' = 'person',
): ReturnType<typeof matchCleanerValue> {
  return {
    matchKind: 'none',
    matchLabel: null,
    ambiguous: true,
    candidates: people.map((person) => ({
      id: person.id,
      label: person.label,
      kind: kind === 'crew' ? 'crew' : person.kind,
    })),
    resolvedUserIds: [],
    resolvedRosterIds: [],
    unresolved: true,
  };
}

export function parseCleanerIdsFromValue(value: string | null | undefined): string[] {
  return parseImportedEmployeeIds(value);
}
