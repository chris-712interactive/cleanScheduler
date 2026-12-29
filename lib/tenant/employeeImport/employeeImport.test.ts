import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canAssignImportedVisits,
  canImportTenantEmployees,
} from '@/lib/tenant/employeeImport/access';
import { buildEmployeeImportErrorCsv } from '@/lib/tenant/employeeImport/errorCsv';
import { disposeEmployeeImportDrafts } from '@/lib/tenant/employeeImport/matchExisting';
import { matchCleanerValue } from '@/lib/tenant/employeeImport/matchCleaners';
import { isInactiveEmployeeStatus, splitCleanerValue } from '@/lib/tenant/employeeImport/names';
import { parseEmployeeImportCsv } from '@/lib/tenant/employeeImport/parseEmployeeImportCsv';
import {
  buildEmployeeImportPreview,
  employeeImportExceedsSeats,
} from '@/lib/tenant/employeeImport/preview';
import { ENCRYPTED_TABLE_COLUMNS } from '@/lib/security/columnEncryptionFields';

const members = [
  {
    userId: 'user-drew',
    membershipId: 'mem-drew',
    email: 'drew.cleaner@example.test',
    displayName: 'Drew Cleaner',
    isActive: true,
    role: 'employee',
  },
  {
    userId: 'user-old',
    membershipId: 'mem-old',
    email: 'old.cleaner@example.test',
    displayName: 'Old Cleaner',
    isActive: false,
    role: 'employee',
  },
];

describe('employee CSV import', () => {
  it('requires a name and email and skips inactive rows', () => {
    const parsed = parseEmployeeImportCsv(
      [
        'Full name,Email,Status',
        'Alex Rivera,alex.rivera@example.test,Active',
        'Inactive Person,inactive.person@example.test,Deactivated',
        'No Email,,Active',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeEmployeeImportDrafts({
      drafts: parsed.parsed.drafts,
      members,
      invites: [],
      roster: [],
    });
    expect(rows[0]?.action).toBe('invite');
    expect(rows[1]?.skipReason).toBe('inactive');
    expect(rows[2]?.skipReason).toBe('missing_email');
    expect(parsed.parsed.drafts[0]?.fullName).toBe('Alex Rivera');
    expect(parsed.parsed.drafts[0]?.email).toBe('alex.rivera@example.test');
    expect(isInactiveEmployeeStatus('archived')).toBe(true);
  });

  it('does not re-invite members, pending invites, or a repeated file row', () => {
    const parsed = parseEmployeeImportCsv(
      [
        'Full name,Email,Employee id',
        'Drew Cleaner,drew.cleaner@example.test,E-1',
        'Pending Person,pending.person@example.test,E-2',
        'Alex Rivera,alex.rivera@example.test,E-3',
        'Alex Rivera,alex.rivera@example.test,E-3',
        'Drew Cleaner,other.drew@example.test,E-4',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeEmployeeImportDrafts({
      drafts: parsed.parsed.drafts,
      members,
      invites: [{ token: 'invite-1', email: 'pending.person@example.test' }],
      roster: [],
    });
    expect(rows[0]?.skipReason).toBe('existing_member');
    expect(rows[1]?.skipReason).toBe('pending_invite');
    expect(rows[2]?.action).toBe('invite');
    expect(rows[3]?.skipReason).toBe('duplicate');
    expect(rows[4]?.skipReason).toBe('name_email_conflict');
  });

  it('blocks confirm when selected invites exceed remaining field seats', () => {
    expect(employeeImportExceedsSeats(3, 5, 6)).toBe(true);
    expect(employeeImportExceedsSeats(1, 5, 6)).toBe(false);
    expect(employeeImportExceedsSeats(20, 0, null)).toBe(false);
  });

  it('matches imported cleaners by id, then email, then exact name, and flags ambiguity', () => {
    const roster = [
      {
        id: 'roster-alex',
        email: 'alex.rivera@example.test',
        fullName: 'Alex Rivera',
        importedEmployeeId: 'E-9',
        userId: null,
        inviteToken: 'tok',
      },
    ];
    expect(
      matchCleanerValue({
        cleanerValue: 'Someone Else',
        importedEmployeeIds: ['E-9'],
        members,
        invites: [],
        roster,
        crews: [],
        crewsEnabled: false,
      }).matchKind,
    ).toBe('employee_id');
    expect(
      matchCleanerValue({
        cleanerValue: 'drew cleaner',
        importedEmployeeIds: [],
        members,
        invites: [],
        roster,
        crews: [],
        crewsEnabled: false,
      }).resolvedUserIds,
    ).toEqual(['user-drew']);
    expect(
      matchCleanerValue({
        cleanerValue: 'Drew Cleaner',
        importedEmployeeIds: [],
        members: [
          ...members,
          {
            userId: 'user-drew-2',
            membershipId: 'mem-drew-2',
            email: 'drew.two@example.test',
            displayName: 'Drew Cleaner',
            isActive: true,
            role: 'employee',
          },
        ],
        invites: [],
        roster: [],
        crews: [],
        crewsEnabled: false,
      }).ambiguous,
    ).toBe(true);
    expect(splitCleanerValue('Alex Rivera, Drew Cleaner', ',')).toEqual([
      'Alex Rivera',
      'Drew Cleaner',
    ]);
    expect(
      matchCleanerValue({
        cleanerValue: 'alex.rivera@example.test',
        importedEmployeeIds: [],
        members: [
          ...members,
          {
            userId: 'user-alex',
            membershipId: 'mem-alex',
            email: 'alex.rivera@example.test',
            displayName: 'Alex Rivera',
            isActive: true,
            role: 'employee',
          },
        ],
        invites: [],
        roster: [
          {
            id: 'roster-alex',
            email: 'alex.rivera@example.test',
            fullName: 'Alex Rivera',
            importedEmployeeId: 'E-9',
            userId: 'user-alex',
            inviteToken: 'tok',
          },
        ],
        crews: [],
        crewsEnabled: false,
      }).ambiguous,
    ).toBe(false);
  });

  it('flags a roster name that already uses a different email', () => {
    const parsed = parseEmployeeImportCsv(
      ['Full name,Email', 'Alex Rivera,other.alex@example.test'].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeEmployeeImportDrafts({
      drafts: parsed.parsed.drafts,
      members: [],
      invites: [],
      roster: [
        {
          id: 'roster-alex',
          email: 'alex.rivera@example.test',
          fullName: 'Alex Rivera',
          importedEmployeeId: null,
          userId: null,
          inviteToken: null,
        },
      ],
    });
    expect(rows[0]?.skipReason).toBe('name_email_conflict');
  });

  it('shows every preview row so each person can be reviewed', () => {
    const drafts = Array.from({ length: 51 }, (_, index) => ({
      sourceRow: index + 2,
      fullName: `Person ${index}`,
      firstName: null,
      lastName: null,
      email: `person.${index}@example.test`,
      phone: null,
      importedEmployeeId: null,
      statusRaw: null,
      selected: true,
    }));
    const preview = buildEmployeeImportPreview({
      parsed: {
        drafts,
        headers: ['Full name', 'Email'],
        fieldMap: [],
        mappedColumns: [],
        ignoredColumns: [],
      },
      dispositions: disposeEmployeeImportDrafts({
        drafts,
        members: [],
        invites: [],
        roster: [],
      }),
      fieldUsed: 0,
      fieldLimit: null,
    });
    expect(preview.rows).toHaveLength(51);
  });

  it('lets confirm save imported ids when every row is already a member or invite', () => {
    const wizard = readFileSync(
      join(process.cwd(), 'app/tenant/employees/import/EmployeeImportWizard.tsx'),
      'utf8',
    );
    expect(wizard).toContain('preview.counts.invites > 0 || preview.counts.existing > 0');
  });

  it('keeps a replacement crew on a split series and skips applied visits on accept', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/0182_employee_import.sql'),
      'utf8',
    );
    const assign = readFileSync(
      join(process.cwd(), 'lib/tenant/employeeImport/assignImportedVisits.ts'),
      'utf8',
    );
    const materializer = readFileSync(
      join(process.cwd(), 'lib/schedule/recurringVisitMaterialize.ts'),
      'utf8',
    );
    expect(sql).toContain('when v_crew is not null then v_replacement_assignees');
    expect(sql).toContain('imported_assignment_applied_at = case');
    expect(materializer).toContain('importedAssigneesForRule');
    expect(assign).toContain(".is('imported_assignment_applied_at', null)");
  });

  it('looks up member emails by tenant user id instead of listing every auth user', () => {
    const load = readFileSync(
      join(process.cwd(), 'lib/tenant/employeeImport/loadExisting.ts'),
      'utf8',
    );
    expect(load).toContain('getUserById');
    expect(load).not.toContain('listUsers');
  });

  it('limits import and assignment to the right permissions', () => {
    const invite = new Set(['team.invite'] as const);
    const assign = new Set(['team.invite', 'schedule.manage'] as const);
    expect(canImportTenantEmployees('admin', invite)).toBe(true);
    expect(canImportTenantEmployees('employee', invite)).toBe(false);
    expect(canImportTenantEmployees('viewer', invite)).toBe(false);
    expect(canAssignImportedVisits('admin', invite)).toBe(false);
    expect(canAssignImportedVisits('admin', assign)).toBe(true);
    expect(canAssignImportedVisits('owner', assign)).toBe(true);
  });

  it('encrypts imported phones and cleaner values', () => {
    expect(ENCRYPTED_TABLE_COLUMNS.tenant_imported_employees).toEqual([
      { column: 'phone', kind: 'phone', hashColumn: 'phone_lookup_hash' },
    ]);
    expect(
      ENCRYPTED_TABLE_COLUMNS.tenant_scheduled_visits?.some(
        (column) => column.column === 'imported_cleaner_value',
      ),
    ).toBe(true);
    expect(
      ENCRYPTED_TABLE_COLUMNS.recurring_appointment_rules?.some(
        (column) => column.column === 'imported_cleaner_value',
      ),
    ).toBe(true);
  });

  it('keeps assignment silent and uses the imported name only for a new account', () => {
    const assign = readFileSync(
      join(process.cwd(), 'lib/tenant/employeeImport/assignImportedVisits.ts'),
      'utf8',
    );
    const accept = readFileSync(
      join(process.cwd(), 'lib/tenant/employeeImport/onInviteAccepted.ts'),
      'utf8',
    );
    const materializer = readFileSync(
      join(process.cwd(), 'lib/schedule/recurringVisitMaterialize.ts'),
      'utf8',
    );
    expect(assign).not.toContain('queueCleanerScheduleNotice');
    expect(assign).not.toContain('notifyCustomer');
    expect(assign).not.toContain('emitVisitWebhookEvent');
    expect(accept).toContain('isNewAccount');
    expect(accept).toContain('display_name');
    expect(materializer).toContain('importedAssigneesForRule');
    expect(materializer).toContain('imported_assignment_applied_at');
    const actions = readFileSync(
      join(process.cwd(), 'app/tenant/employees/importActions.ts'),
      'utf8',
    );
    expect(actions).toContain("assertPermission(permissions, 'schedule.manage')");
    const previewFn = actions.slice(actions.indexOf('previewImportedVisitAssignment'));
    expect(previewFn).toContain("assertPermission(permissions, 'schedule.manage')");
  });

  it('writes a formula-safe error CSV', () => {
    const csv = buildEmployeeImportErrorCsv([
      { sourceRow: 2, name: '=HACK', email: 'a@example.test', reason: 'Skipped' },
    ]);
    expect(csv).toContain("'=HACK");
  });
});
