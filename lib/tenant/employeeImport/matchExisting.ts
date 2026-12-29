import { isInactiveEmployeeStatus, normalizePersonName } from '@/lib/tenant/employeeImport/names';
import type {
  EmployeeImportDisposition,
  EmployeeImportDraft,
  EmployeeImportSkipReason,
} from '@/lib/tenant/employeeImport/types';

export type ExistingEmployeeMember = {
  userId: string;
  membershipId: string;
  email: string | null;
  displayName: string | null;
  isActive: boolean;
  role: string;
};

export type ExistingEmployeeInvite = {
  token: string;
  email: string;
};

export type EmployeeImportDispositionExtras = {
  matchedMemberUserId?: string | null;
  matchedRosterId?: string | null;
  matchedInviteToken?: string | null;
};

export type ExistingImportedEmployee = {
  id: string;
  email: string;
  fullName: string;
  importedEmployeeId: string | null;
  userId: string | null;
  inviteToken: string | null;
};

function skip(
  draft: EmployeeImportDraft,
  reason: EmployeeImportSkipReason,
  detail: string,
  extras: Partial<EmployeeImportDisposition> = {},
): EmployeeImportDisposition {
  return {
    draft,
    action: 'skip',
    skipReason: reason,
    skipDetail: detail,
    matchedMemberUserId: extras.matchedMemberUserId ?? null,
    matchedRosterId: extras.matchedRosterId ?? null,
    matchedInviteToken: extras.matchedInviteToken ?? null,
    willInvite: false,
  };
}

function indexBy<T>(rows: T[], key: (row: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const value = key(row);
    if (!value) continue;
    const list = map.get(value) ?? [];
    list.push(row);
    map.set(value, list);
  }
  return map;
}

export function disposeEmployeeImportDrafts(params: {
  drafts: EmployeeImportDraft[];
  members: ExistingEmployeeMember[];
  invites: ExistingEmployeeInvite[];
  roster: ExistingImportedEmployee[];
}): EmployeeImportDisposition[] {
  const membersByEmail = indexBy(params.members, (row) => row.email?.toLowerCase() ?? null);
  const membersByName = indexBy(params.members, (row) =>
    row.displayName ? normalizePersonName(row.displayName) : null,
  );
  const invitesByEmail = indexBy(params.invites, (row) => row.email.toLowerCase());
  const rosterById = indexBy(params.roster, (row) =>
    row.importedEmployeeId ? row.importedEmployeeId.toLowerCase() : null,
  );
  const rosterByEmail = indexBy(params.roster, (row) => row.email.toLowerCase());
  const rosterByName = indexBy(params.roster, (row) => normalizePersonName(row.fullName));

  const seenIds = new Set<string>();
  const seenEmails = new Set<string>();
  const seenNames = new Set<string>();

  return params.drafts.map((draft) => {
    if (!draft.selected) {
      return skip(draft, 'unchecked', 'This person was left unchecked.');
    }
    if (isInactiveEmployeeStatus(draft.statusRaw)) {
      return skip(
        draft,
        'inactive',
        'Inactive, deactivated, archived, or deleted rows are skipped.',
      );
    }
    if (!draft.fullName) {
      return skip(draft, 'invalid', 'A full name or first and last name is required.');
    }
    if (!draft.email) {
      return skip(
        draft,
        'missing_email',
        'A valid email is required before this person can be imported.',
      );
    }

    const email = draft.email.toLowerCase();
    const nameKey = normalizePersonName(draft.fullName);
    const sourceId = draft.importedEmployeeId?.toLowerCase() ?? null;

    if (sourceId && seenIds.has(sourceId)) {
      return skip(draft, 'duplicate', 'This employee id is already in the file.');
    }
    if (seenEmails.has(email)) {
      return skip(draft, 'duplicate', 'This email is already in the file.');
    }

    const rosterMatch =
      (sourceId ? rosterById.get(sourceId)?.[0] : undefined) ??
      rosterByEmail.get(email)?.[0] ??
      (rosterByName.get(nameKey)?.length === 1 ? rosterByName.get(nameKey)?.[0] : undefined);

    const memberByEmail = membersByEmail.get(email) ?? [];
    const memberByName = membersByName.get(nameKey) ?? [];
    const pending = invitesByEmail.get(email) ?? [];

    if (memberByEmail.length > 1) {
      return skip(draft, 'duplicate', 'More than one member uses this email.');
    }
    const member = memberByEmail[0] ?? null;
    if (member) {
      if (!member.isActive) {
        return skip(draft, 'existing_member', 'This person is already a deactivated member.', {
          matchedMemberUserId: member.userId,
          matchedRosterId: rosterMatch?.id ?? null,
        });
      }
      return skip(draft, 'existing_member', 'This person is already a member of this workspace.', {
        matchedMemberUserId: member.userId,
        matchedRosterId: rosterMatch?.id ?? null,
      });
    }
    if (pending.length > 0) {
      return skip(draft, 'pending_invite', 'An invite is already pending for this email.', {
        matchedRosterId: rosterMatch?.id ?? null,
        matchedInviteToken: pending[0]?.token ?? null,
      });
    }
    if (rosterMatch && rosterMatch.email.toLowerCase() === email) {
      return skip(draft, 'duplicate', 'This person is already on the imported roster.', {
        matchedRosterId: rosterMatch.id,
        matchedMemberUserId: rosterMatch.userId,
      });
    }

    const sameNameDifferentEmail = memberByName.filter(
      (row) => (row.email ?? '').toLowerCase() !== email,
    );
    const rosterNameConflict = (rosterByName.get(nameKey) ?? []).filter(
      (row) => row.email.toLowerCase() !== email,
    );
    if (sameNameDifferentEmail.length > 0 || rosterNameConflict.length > 0) {
      return skip(
        draft,
        'name_email_conflict',
        'Someone already has this name with a different email. Choose a different email or leave this person unchecked.',
      );
    }
    if (seenNames.has(nameKey) && !sourceId) {
      return skip(draft, 'duplicate', 'This name is already in the file.');
    }

    if (sourceId) seenIds.add(sourceId);
    seenEmails.add(email);
    seenNames.add(nameKey);

    return {
      draft,
      action: 'invite',
      skipReason: null,
      skipDetail: null,
      matchedMemberUserId: null,
      matchedRosterId: rosterMatch?.id ?? null,
      matchedInviteToken: null,
      willInvite: true,
    };
  });
}

export function employeeSkipReasonLabel(reason: EmployeeImportSkipReason | null): string {
  if (reason === 'inactive') return 'Skip inactive';
  if (reason === 'duplicate') return 'Already here';
  if (reason === 'existing_member') return 'Already a member';
  if (reason === 'pending_invite') return 'Invite pending';
  if (reason === 'invalid') return 'Invalid row';
  if (reason === 'unchecked') return 'Unchecked';
  if (reason === 'missing_email') return 'Needs email';
  if (reason === 'name_email_conflict') return 'Name conflict';
  return 'Skip';
}
