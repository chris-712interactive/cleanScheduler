import { beforeEach, describe, expect, it } from 'vitest';
import {
  assignSavedCrewToSeries,
  clearSavedCrewOnSeries,
  parseSeriesSavedCrewField,
  SERIES_SAVED_CREW_CLEAR,
} from '@/lib/schedule/seriesSavedCrew';

const CREW = '22222222-2222-4222-8222-222222222222';
const OTHER = '55555555-5555-4555-8555-555555555555';
const MEM_MARIA = '33333333-3333-4333-8333-333333333333';
const MEM_JO = '44444444-4444-4444-8444-444444444444';
const MEM_SAM = '66666666-6666-4666-8666-666666666666';

type Visit = {
  id: string;
  tenant_id: string;
  recurring_rule_id: string;
  status: string;
  checked_in_at: string | null;
  starts_at: string;
  staffing_status: string;
  imported_roster_ids: string[] | null;
  imported_assignee_user_ids: string[] | null;
  imported_assignment_applied_at: string | null;
};

type Assignee = { visit_id: string; user_id: string };

const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
const past = new Date(Date.now() - 3 * 86_400_000).toISOString();

function visit(partial: Partial<Visit> & Pick<Visit, 'id'>): Visit {
  return {
    tenant_id: 'tenant-a',
    recurring_rule_id: 'rule-1',
    status: 'scheduled',
    checked_in_at: null,
    starts_at: future,
    staffing_status: 'needs_staffing',
    imported_roster_ids: ['roster-pending'],
    imported_assignee_user_ids: null,
    imported_assignment_applied_at: null,
    ...partial,
  };
}

const harness = {
  savedCrewId: null as string | null,
  visits: [] as Visit[],
  assignees: [] as Assignee[],
  crews: [] as Array<{ id: string; tenant_id: string; is_active: boolean }>,
  links: [] as Array<{ crewId: string; membershipId: string }>,
  members: [] as Array<{ id: string; userId: string; isActive: boolean }>,
};

function assigneesFor(visitId: string): string[] {
  return harness.assignees.filter((row) => row.visit_id === visitId).map((row) => row.user_id);
}

function admin() {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let op = 'select';
      let payload: unknown;
      const builder = {
        select() {
          return builder;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        in(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        is(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        gte(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        update(row: unknown) {
          op = 'update';
          payload = row;
          return builder;
        },
        delete() {
          op = 'delete';
          return builder;
        },
        insert(row: unknown) {
          op = 'insert';
          payload = row;
          return builder;
        },
        maybeSingle: async () => run(false),
        then(resolve: (value: unknown) => void, reject?: (reason: unknown) => void) {
          return Promise.resolve(run(true)).then(resolve, reject);
        },
      };

      function run(list: boolean) {
        if (table === 'tenant_crews') {
          const found = harness.crews.find(
            (crew) => crew.id === filters.id && crew.tenant_id === filters.tenant_id,
          );
          return {
            data: found ? { id: found.id, is_active: found.is_active } : null,
            error: null,
          };
        }
        if (table === 'tenant_crew_members') {
          const rows = harness.links
            .filter((link) => link.crewId === filters.crew_id)
            .map((link) => ({ membership_id: link.membershipId }));
          return { data: rows, error: null };
        }
        if (table === 'tenant_memberships') {
          const wanted = new Set(
            Array.isArray(filters.id)
              ? filters.id
              : Array.isArray(filters.user_id)
                ? filters.user_id
                : [],
          );
          const rows = harness.members.filter((member) => {
            if (filters.tenant_id && filters.tenant_id !== 'tenant-a') return false;
            if (filters.id && !wanted.has(member.id)) return false;
            if (filters.user_id && !wanted.has(member.userId)) return false;
            if (filters.is_active === true && !member.isActive) return false;
            return true;
          });
          const data = rows.map((member) => ({
            id: member.id,
            user_id: member.userId,
            is_active: member.isActive,
            role: 'employee',
            exclude_from_job_schedule: false,
            exclude_from_consultation_schedule: false,
          }));
          return { data: list ? data : (data[0] ?? null), error: null };
        }
        if (table === 'recurring_appointment_rules' && op === 'update') {
          const row = payload as { saved_crew_id: string | null };
          if (
            filters.id !== 'rule-1' ||
            filters.tenant_id !== 'tenant-a' ||
            filters.is_active !== true
          ) {
            return { data: null, error: null };
          }
          harness.savedCrewId = row.saved_crew_id;
          return { data: { id: 'rule-1' }, error: null };
        }
        if (table === 'tenant_scheduled_visits' && op === 'update') {
          const row = payload as Partial<Visit>;
          const ids = new Set(Array.isArray(filters.id) ? filters.id : []);
          for (const item of harness.visits) {
            if (item.tenant_id === filters.tenant_id && ids.has(item.id)) {
              if (row.staffing_status) item.staffing_status = row.staffing_status;
              if ('imported_roster_ids' in row)
                item.imported_roster_ids = row.imported_roster_ids ?? null;
              if ('imported_assignee_user_ids' in row) {
                item.imported_assignee_user_ids = row.imported_assignee_user_ids ?? null;
              }
              if ('imported_assignment_applied_at' in row) {
                item.imported_assignment_applied_at = row.imported_assignment_applied_at ?? null;
              }
            }
          }
          return { data: null, error: null };
        }
        if (table === 'tenant_scheduled_visits') {
          const rows = harness.visits.filter((item) => {
            if (filters.tenant_id && item.tenant_id !== filters.tenant_id) return false;
            if (filters.recurring_rule_id && item.recurring_rule_id !== filters.recurring_rule_id) {
              return false;
            }
            if (filters.status && item.status !== filters.status) return false;
            if ('checked_in_at' in filters && item.checked_in_at !== filters.checked_in_at)
              return false;
            if (typeof filters.starts_at === 'string' && item.starts_at < filters.starts_at)
              return false;
            return true;
          });
          return { data: rows.map((item) => ({ id: item.id })), error: null };
        }
        if (table === 'tenant_scheduled_visit_assignees' && op === 'delete') {
          harness.assignees = harness.assignees.filter((row) => row.visit_id !== filters.visit_id);
          return { data: null, error: null };
        }
        if (table === 'tenant_scheduled_visit_assignees' && op === 'insert') {
          const rows = Array.isArray(payload) ? payload : [payload];
          for (const row of rows as Assignee[]) harness.assignees.push(row);
          return { data: null, error: null };
        }
        if (table === 'tenant_scheduled_visit_assignees') {
          const ids = new Set(Array.isArray(filters.visit_id) ? filters.visit_id : []);
          return {
            data: harness.assignees.filter((row) => ids.has(row.visit_id)),
            error: null,
          };
        }
        return { data: list ? [] : null, error: null };
      }

      return builder;
    },
  };
}

describe('parseSeriesSavedCrewField', () => {
  it('reads leave, clear, and assign', () => {
    expect(parseSeriesSavedCrewField(null)).toEqual({ action: 'unchanged' });
    expect(parseSeriesSavedCrewField('')).toEqual({ action: 'unchanged' });
    expect(parseSeriesSavedCrewField(SERIES_SAVED_CREW_CLEAR)).toEqual({ action: 'clear' });
    expect(parseSeriesSavedCrewField(CREW)).toEqual({ action: 'assign', crewId: CREW });
    expect(parseSeriesSavedCrewField('not-a-crew')).toEqual({ action: 'invalid' });
  });
});

describe('series saved crew assignment', () => {
  beforeEach(() => {
    harness.savedCrewId = null;
    harness.crews = [
      { id: CREW, tenant_id: 'tenant-a', is_active: true },
      { id: OTHER, tenant_id: 'tenant-b', is_active: true },
    ];
    harness.links = [
      { crewId: CREW, membershipId: MEM_MARIA },
      { crewId: CREW, membershipId: MEM_JO },
    ];
    harness.visits = [
      visit({ id: 'future-1' }),
      visit({ id: 'future-2' }),
      visit({ id: 'past-1', starts_at: past }),
      visit({ id: 'done-1', status: 'completed' }),
      visit({ id: 'checked-1', checked_in_at: future }),
      visit({ id: 'other-tenant', tenant_id: 'tenant-b' }),
    ];
    harness.assignees = [{ visit_id: 'past-1', user_id: 'kept' }];
    harness.members = [
      { id: MEM_MARIA, userId: 'maria', isActive: true },
      { id: MEM_JO, userId: 'jo', isActive: true },
    ];
  });

  it('stores the crew and copies active members onto future open visits', async () => {
    const result = await assignSavedCrewToSeries(admin() as never, {
      tenantId: 'tenant-a',
      ruleId: 'rule-1',
      crewId: CREW,
    });
    expect(result.ok).toBe(true);
    expect(harness.savedCrewId).toBe(CREW);
    expect(assigneesFor('future-1').sort()).toEqual(['jo', 'maria']);
    expect(assigneesFor('future-2').sort()).toEqual(['jo', 'maria']);
    expect(assigneesFor('past-1')).toEqual(['kept']);
    expect(assigneesFor('done-1')).toEqual([]);
    expect(assigneesFor('checked-1')).toEqual([]);
    expect(assigneesFor('other-tenant')).toEqual([]);
    expect(harness.visits.find((row) => row.id === 'future-1')?.staffing_status).toBe('assigned');
    expect(harness.visits.find((row) => row.id === 'future-1')?.imported_roster_ids).toBeNull();
    expect(
      harness.visits.find((row) => row.id === 'future-1')?.imported_assignment_applied_at,
    ).toBeTruthy();
  });

  it('replaces future members when the series crew changes', async () => {
    await assignSavedCrewToSeries(admin() as never, {
      tenantId: 'tenant-a',
      ruleId: 'rule-1',
      crewId: CREW,
    });
    harness.crews.push({ id: OTHER, tenant_id: 'tenant-a', is_active: true });
    harness.members.push({ id: MEM_SAM, userId: 'sam', isActive: true });
    harness.links = [{ crewId: OTHER, membershipId: MEM_SAM }];
    const changed = await assignSavedCrewToSeries(admin() as never, {
      tenantId: 'tenant-a',
      ruleId: 'rule-1',
      crewId: OTHER,
    });
    expect(changed.ok).toBe(true);
    expect(harness.savedCrewId).toBe(OTHER);
    expect(assigneesFor('future-1')).toEqual(['sam']);
    expect(assigneesFor('future-2')).toEqual(['sam']);
    expect(assigneesFor('past-1')).toEqual(['kept']);
  });

  it('clears the series crew and future assignees', async () => {
    await assignSavedCrewToSeries(admin() as never, {
      tenantId: 'tenant-a',
      ruleId: 'rule-1',
      crewId: CREW,
    });
    const cleared = await clearSavedCrewOnSeries(admin() as never, {
      tenantId: 'tenant-a',
      ruleId: 'rule-1',
    });
    expect(cleared.ok).toBe(true);
    expect(harness.savedCrewId).toBeNull();
    expect(assigneesFor('future-1')).toEqual([]);
    expect(assigneesFor('future-2')).toEqual([]);
    expect(assigneesFor('past-1')).toEqual(['kept']);
    expect(harness.visits.find((row) => row.id === 'future-1')?.staffing_status).toBe(
      'needs_staffing',
    );
    expect(harness.visits.find((row) => row.id === 'future-1')?.imported_roster_ids).toBeNull();
    expect(
      harness.visits.find((row) => row.id === 'future-1')?.imported_assignment_applied_at,
    ).toBeTruthy();
  });

  it('does not store a crew from another workspace', async () => {
    harness.crews = harness.crews.filter((crew) => crew.tenant_id !== 'tenant-a');
    const result = await assignSavedCrewToSeries(admin() as never, {
      tenantId: 'tenant-a',
      ruleId: 'rule-1',
      crewId: CREW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/not found/i);
    expect(harness.savedCrewId).toBeNull();
    expect(assigneesFor('future-1')).toEqual([]);
  });
});
