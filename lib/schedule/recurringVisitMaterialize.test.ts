import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recurringOccurrencesToInsert } from '@/lib/schedule/recurringOccurrencePlan';

const CREW = '22222222-2222-4222-8222-222222222222';
const MEM_MARIA = '33333333-3333-4333-8333-333333333333';
const PAGE = 1000;

type RuleFixture = {
  id: string;
  tenant_id: string;
  customer_id: string;
  property_id: null;
  quote_id: null;
  expected_amount_cents: null;
  title: string;
  rrule_definition: string;
  anchor_starts_at: string;
  visit_duration_minutes: number;
  horizon_days: number;
  is_active: boolean;
  saved_crew_id: string | null;
  created_at: string;
  updated_at: string;
};

function ruleFixture(overrides: Partial<RuleFixture> & Pick<RuleFixture, 'id'>): RuleFixture {
  const now = new Date().toISOString();
  return {
    tenant_id: 'tenant-a',
    customer_id: 'cust-1',
    property_id: null,
    quote_id: null,
    expected_amount_cents: null,
    title: 'Weekly',
    rrule_definition: 'FREQ=DAILY;INTERVAL=1',
    anchor_starts_at: now,
    visit_duration_minutes: 60,
    horizon_days: 3,
    is_active: true,
    saved_crew_id: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

const harness = vi.hoisted(() => ({
  enabled: true,
  rules: [] as RuleFixture[],
  existingVisits: [] as Array<{
    id: string;
    tenant_id: string;
    recurring_rule_id: string;
    starts_at: string;
  }>,
  skips: [] as Array<{ id: string; recurring_rule_id: string; starts_at: string }>,
  assigneeInserts: [] as Array<Array<{ visit_id: string; user_id: string }>>,
  visitInserts: [] as Array<{
    staffing_status?: string;
    recurring_rule_id: string;
    starts_at: string;
  }>,
  ruleRanges: [] as Array<[number, number]>,
  visitInsertShouldConflict: false,
}));

vi.mock('@/lib/crews/savedCrewGate', () => ({
  readSavedCrewsGate: async () =>
    harness.enabled
      ? { enabled: true, plan: 'business' }
      : {
          enabled: false,
          plan: 'starter',
          message: 'Upgrade to use saved crews.',
        },
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const inFilters: Record<string, unknown[]> = {};
      let op = 'select';
      let payload: unknown;
      let gteStarts: string | undefined;
      let lteStarts: string | undefined;
      let rangeFrom = 0;
      let rangeTo = Number.POSITIVE_INFINITY;
      let ordered = false;
      const builder = {
        select() {
          return builder;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        in(column: string, values: unknown[]) {
          inFilters[column] = values;
          return builder;
        },
        gte(column: string, value: string) {
          if (column === 'starts_at') gteStarts = value;
          return builder;
        },
        lte(column: string, value: string) {
          if (column === 'starts_at') lteStarts = value;
          return builder;
        },
        order() {
          ordered = true;
          return builder;
        },
        range(from: number, to: number) {
          rangeFrom = from;
          rangeTo = to;
          if (table === 'recurring_appointment_rules') {
            harness.ruleRanges.push([from, to]);
          }
          return builder;
        },
        insert(row: unknown) {
          op = 'insert';
          payload = row;
          return builder;
        },
        maybeSingle: async () => run(true),
        then(resolve: (value: unknown) => void, reject?: (reason: unknown) => void) {
          return Promise.resolve(run(false)).then(resolve, reject);
        },
      };

      function inWindow(startsAt: string): boolean {
        if (gteStarts && startsAt < gteStarts) return false;
        if (lteStarts && startsAt > lteStarts) return false;
        return true;
      }

      function page<T>(rows: T[]): T[] {
        const sorted = ordered ? rows : rows;
        return sorted.slice(rangeFrom, rangeTo + 1);
      }

      function run(single: boolean) {
        if (table === 'recurring_appointment_rules') {
          const rows = [...harness.rules]
            .filter((rule) =>
              filters.is_active == null ? true : rule.is_active === filters.is_active,
            )
            .sort((a, b) => a.id.localeCompare(b.id));
          return { data: page(rows), error: null };
        }
        if (table === 'tenants') {
          const ids = (inFilters.id as string[] | undefined) ?? ['tenant-a'];
          const rows = ids
            .map((id) => ({ id, timezone: 'America/New_York' }))
            .sort((a, b) => a.id.localeCompare(b.id));
          return { data: page(rows), error: null };
        }
        if (table === 'tenant_scheduled_visits' && op === 'insert') {
          const rows = (Array.isArray(payload) ? payload : [payload]) as Array<{
            staffing_status?: string;
            recurring_rule_id: string;
            starts_at: string;
          }>;
          if (harness.visitInsertShouldConflict && rows.length > 1) {
            return { data: null, error: { code: '23505', message: 'duplicate' } };
          }
          const inserted = rows.map((row) => {
            harness.visitInserts.push(row);
            return {
              id: `visit-${harness.visitInserts.length}`,
              starts_at: row.starts_at,
              recurring_rule_id: row.recurring_rule_id,
            };
          });
          if (single) return { data: inserted[0] ?? null, error: null };
          return { data: inserted, error: null };
        }
        if (table === 'tenant_scheduled_visits') {
          const ruleIds = inFilters.recurring_rule_id as string[] | undefined;
          const rows = harness.existingVisits
            .filter((row) => {
              if (filters.tenant_id && row.tenant_id !== filters.tenant_id) return false;
              if (
                filters.recurring_rule_id &&
                row.recurring_rule_id !== filters.recurring_rule_id
              ) {
                return false;
              }
              if (ruleIds && !ruleIds.includes(row.recurring_rule_id)) return false;
              return inWindow(row.starts_at);
            })
            .sort((a, b) => a.id.localeCompare(b.id));
          return { data: page(rows), error: null };
        }
        if (table === 'recurring_appointment_occurrence_skips') {
          const ruleIds = inFilters.recurring_rule_id as string[] | undefined;
          const rows = harness.skips
            .filter((row) => {
              if (
                filters.recurring_rule_id &&
                row.recurring_rule_id !== filters.recurring_rule_id
              ) {
                return false;
              }
              if (ruleIds && !ruleIds.includes(row.recurring_rule_id)) return false;
              return inWindow(row.starts_at);
            })
            .sort((a, b) => a.id.localeCompare(b.id));
          return { data: page(rows), error: null };
        }
        if (table === 'tenant_crews') {
          return {
            data: filters.id === CREW ? { id: CREW, is_active: true } : null,
            error: null,
          };
        }
        if (table === 'tenant_crew_members') {
          return { data: [{ membership_id: MEM_MARIA }], error: null };
        }
        if (table === 'tenant_memberships') {
          return {
            data: [
              {
                id: MEM_MARIA,
                user_id: 'maria',
                is_active: true,
                role: 'employee',
                exclude_from_job_schedule: false,
                exclude_from_consultation_schedule: false,
              },
            ],
            error: null,
          };
        }
        if (table === 'tenant_scheduled_visit_assignees' && op === 'insert') {
          harness.assigneeInserts.push(payload as Array<{ visit_id: string; user_id: string }>);
          return { data: null, error: null };
        }
        return { data: [], error: null };
      }

      return builder;
    },
  }),
}));

import {
  materializeRecurringVisitsForAllTenants,
  RECURRING_MATERIALIZE_PAGE_SIZE,
} from '@/lib/schedule/recurringVisitMaterialize';

describe('materializeRecurringVisitsForAllTenants saved crew', () => {
  beforeEach(() => {
    harness.enabled = true;
    harness.assigneeInserts = [];
    harness.visitInserts = [];
    harness.existingVisits = [];
    harness.skips = [];
    harness.ruleRanges = [];
    harness.visitInsertShouldConflict = false;
    harness.rules = [
      ruleFixture({ id: 'rule-crew', saved_crew_id: CREW }),
      ruleFixture({ id: 'rule-open', title: 'Open', saved_crew_id: null }),
    ];
  });

  it('copies the saved crew onto generated visits and leaves an unassigned series alone', async () => {
    const result = await materializeRecurringVisitsForAllTenants();
    expect(result.errors).toEqual([]);
    const crewed = harness.visitInserts.filter((row) => row.recurring_rule_id === 'rule-crew');
    const open = harness.visitInserts.filter((row) => row.recurring_rule_id === 'rule-open');
    expect(crewed.length).toBeGreaterThan(0);
    expect(open.length).toBeGreaterThan(0);
    expect(crewed.every((row) => row.staffing_status === 'assigned')).toBe(true);
    expect(open.every((row) => row.staffing_status === undefined)).toBe(true);
    expect(harness.assigneeInserts.flat().every((row) => row.user_id === 'maria')).toBe(true);
    expect(harness.assigneeInserts.flat()).toHaveLength(crewed.length);
  });

  it('does not copy a saved crew while the plan gate is off', async () => {
    harness.enabled = false;
    const result = await materializeRecurringVisitsForAllTenants();
    expect(result.errors).toEqual([]);
    expect(harness.visitInserts.length).toBeGreaterThan(0);
    expect(harness.assigneeInserts).toEqual([]);
    expect(harness.visitInserts.every((row) => row.staffing_status === undefined)).toBe(true);
  });
});

describe('materializeRecurringVisitsForAllTenants paging and isolation', () => {
  beforeEach(() => {
    harness.enabled = true;
    harness.assigneeInserts = [];
    harness.visitInserts = [];
    harness.existingVisits = [];
    harness.skips = [];
    harness.ruleRanges = [];
    harness.visitInsertShouldConflict = false;
    harness.rules = [];
  });

  it('pages past 1,000 active rules and inserts the same visits as the occurrence plan', async () => {
    const anchor = new Date().toISOString();
    harness.rules = Array.from({ length: PAGE + 1 }, (_, index) =>
      ruleFixture({
        id: `rule-${String(index).padStart(4, '0')}`,
        title: `Series ${index}`,
        rrule_definition: 'FREQ=DAILY;INTERVAL=1',
        anchor_starts_at: anchor,
        horizon_days: 2,
      }),
    );

    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const until = new Date(from.getTime());
    until.setUTCDate(until.getUTCDate() + 2);
    const expected = recurringOccurrencesToInsert({
      rruleDefinition: 'FREQ=DAILY;INTERVAL=1',
      anchorStartsAt: anchor,
      timeZone: 'America/New_York',
      from,
      until,
      existingStartsAt: [],
      skippedStartsAt: [],
    });

    const result = await materializeRecurringVisitsForAllTenants();
    expect(result.errors).toEqual([]);
    expect(result.rules).toBe(PAGE + 1);
    expect(RECURRING_MATERIALIZE_PAGE_SIZE).toBe(PAGE);
    expect(harness.ruleRanges[0]).toEqual([0, PAGE - 1]);
    expect(harness.ruleRanges[1]).toEqual([PAGE, PAGE * 2 - 1]);
    expect(harness.visitInserts).toHaveLength(expected.insertStartsAt.length * (PAGE + 1));
    const firstRuleStarts = harness.visitInserts
      .filter((row) => row.recurring_rule_id === 'rule-0000')
      .map((row) => row.starts_at)
      .sort();
    expect(firstRuleStarts).toEqual([...expected.insertStartsAt].sort());
    const lastRuleStarts = harness.visitInserts
      .filter((row) => row.recurring_rule_id === `rule-${String(PAGE).padStart(4, '0')}`)
      .map((row) => row.starts_at)
      .sort();
    expect(lastRuleStarts).toEqual([...expected.insertStartsAt].sort());
  }, 20_000);

  it('skips an existing visit and an occurrence skip, and isolates an empty rule', async () => {
    const anchor = new Date().toISOString();
    harness.rules = [
      ruleFixture({
        id: 'rule-keep',
        rrule_definition: 'FREQ=DAILY;INTERVAL=1',
        anchor_starts_at: anchor,
        horizon_days: 5,
      }),
      ruleFixture({
        id: 'rule-empty',
        rrule_definition: '   ',
        anchor_starts_at: anchor,
      }),
    ];

    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const until = new Date(from.getTime());
    until.setUTCDate(until.getUTCDate() + 5);
    const planned = recurringOccurrencesToInsert({
      rruleDefinition: 'FREQ=DAILY;INTERVAL=1',
      anchorStartsAt: anchor,
      timeZone: 'America/New_York',
      from,
      until,
      existingStartsAt: [],
      skippedStartsAt: [],
    });
    const existingStart = planned.insertStartsAt[0];
    const skippedStart = planned.insertStartsAt[1];
    expect(existingStart).toBeTruthy();
    expect(skippedStart).toBeTruthy();
    harness.existingVisits = [
      {
        id: 'visit-existing',
        tenant_id: 'tenant-a',
        recurring_rule_id: 'rule-keep',
        starts_at: existingStart!,
      },
    ];
    harness.skips = [{ id: 'skip-1', recurring_rule_id: 'rule-keep', starts_at: skippedStart! }];

    const result = await materializeRecurringVisitsForAllTenants();
    expect(result.errors).toEqual(['rule-empty: empty rrule_definition']);
    expect(result.skippedDuplicates).toBeGreaterThanOrEqual(2);
    const insertedStarts = harness.visitInserts
      .filter((row) => row.recurring_rule_id === 'rule-keep')
      .map((row) => row.starts_at);
    expect(insertedStarts).not.toContain(existingStart);
    expect(insertedStarts).not.toContain(skippedStart);
    expect(insertedStarts.sort()).toEqual(
      planned.insertStartsAt.filter((iso) => iso !== existingStart && iso !== skippedStart).sort(),
    );
  });
});
