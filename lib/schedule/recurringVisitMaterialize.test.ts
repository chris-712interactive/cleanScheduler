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
    id: string;
    staffing_status?: string;
    recurring_rule_id: string;
    starts_at: string;
  }>,
  ruleQueries: [] as Array<{ afterId: string | null; limit: number | null }>,
  visitInsertCalls: [] as Array<{ batch: boolean; count: number }>,
  visitInsertShouldConflict: false,
  visitInsertBatchError: null as { code?: string; message: string } | null,
  crewLookupFailures: 0,
  crewLookups: 0,
  ruleServerLimit: null as number | null,
  plannerExistingStarts: [] as string[][],
}));

vi.mock('@/lib/schedule/recurringOccurrencePlan', async (importOriginal) => {
  const actual = (await importOriginal()) as {
    recurringOccurrencesToInsert: (params: { existingStartsAt: readonly string[] }) => {
      insertStartsAt: string[];
      skippedDuplicates: number;
    };
  };
  return {
    ...actual,
    recurringOccurrencesToInsert: (params: { existingStartsAt: readonly string[] }) => {
      harness.plannerExistingStarts.push([...params.existingStartsAt]);
      return actual.recurringOccurrencesToInsert(params);
    },
  };
});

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
      let limitCount: number | null = null;
      let afterId: string | null = null;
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
        is() {
          return builder;
        },
        not() {
          return builder;
        },
        gt(column: string, value: string) {
          if (column === 'id') afterId = value;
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
          return builder;
        },
        limit(count: number) {
          limitCount = count;
          return builder;
        },
        range(from: number, to: number) {
          rangeFrom = from;
          rangeTo = to;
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
        const startMs = Date.parse(startsAt);
        if (gteStarts && startMs < Date.parse(gteStarts)) return false;
        if (lteStarts && startMs > Date.parse(lteStarts)) return false;
        return true;
      }

      function page<T>(rows: T[]): T[] {
        let sliced = rows.slice(rangeFrom, rangeTo + 1);
        const cap = limitCount ?? harness.ruleServerLimit;
        if (table === 'recurring_appointment_rules' && harness.ruleServerLimit != null) {
          sliced = sliced.slice(0, harness.ruleServerLimit);
        } else if (cap != null) {
          sliced = sliced.slice(0, cap);
        }
        return sliced;
      }

      function run(single: boolean) {
        if (table === 'recurring_appointment_rules') {
          harness.ruleQueries.push({ afterId, limit: limitCount });
          const rows = [...harness.rules]
            .filter((rule) =>
              filters.is_active == null ? true : rule.is_active === filters.is_active,
            )
            .filter((rule) => (afterId ? rule.id > afterId : true))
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
          harness.visitInsertCalls.push({ batch: rows.length > 1, count: rows.length });
          if (rows.length > 1 && harness.visitInsertBatchError) {
            return { data: null, error: harness.visitInsertBatchError };
          }
          if (harness.visitInsertShouldConflict && rows.length > 1) {
            return { data: null, error: { code: '23505', message: 'duplicate' } };
          }
          const inserted = rows.map((row) => {
            const saved = {
              id: `visit-${harness.visitInserts.length + 1}`,
              staffing_status: row.staffing_status,
              recurring_rule_id: row.recurring_rule_id,
              starts_at: row.starts_at,
            };
            harness.visitInserts.push(saved);
            return {
              id: saved.id,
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
          harness.crewLookups += 1;
          if (harness.crewLookupFailures > 0) {
            harness.crewLookupFailures -= 1;
            return { data: null, error: { message: 'crew lookup failed' } };
          }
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
    harness.ruleQueries = [];
    harness.visitInsertCalls = [];
    harness.visitInsertShouldConflict = false;
    harness.visitInsertBatchError = null;
    harness.crewLookupFailures = 0;
    harness.crewLookups = 0;
    harness.ruleServerLimit = null;
    harness.plannerExistingStarts = [];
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
    const crewedIds = new Set(crewed.map((row) => row.id));
    const openIds = new Set(open.map((row) => row.id));
    const assignedVisitIds = harness.assigneeInserts.flat().map((row) => row.visit_id);
    expect(assignedVisitIds.every((visitId) => crewedIds.has(visitId))).toBe(true);
    expect(assignedVisitIds.some((visitId) => openIds.has(visitId))).toBe(false);
    expect(harness.assigneeInserts.flat().every((row) => row.user_id === 'maria')).toBe(true);
    expect(assignedVisitIds).toHaveLength(crewed.length);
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
    harness.ruleQueries = [];
    harness.visitInsertCalls = [];
    harness.visitInsertShouldConflict = false;
    harness.visitInsertBatchError = null;
    harness.crewLookupFailures = 0;
    harness.crewLookups = 0;
    harness.ruleServerLimit = null;
    harness.plannerExistingStarts = [];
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
    expect(harness.ruleQueries[0]).toEqual({ afterId: null, limit: PAGE });
    expect(harness.ruleQueries[1]).toEqual({ afterId: 'rule-0999', limit: PAGE });
    expect(harness.ruleQueries.at(-1)?.afterId).toBe('rule-1000');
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

  it('keeps a +00:00 visit that sits exactly on the lower window bound', async () => {
    const frozen = new Date('2026-12-28T15:04:05.000Z');
    vi.useFakeTimers();
    vi.setSystemTime(frozen);
    try {
      const from = new Date(Date.UTC(2026, 11, 28));
      const windowStart = new Date(from.getTime() - 2 * 86_400_000).toISOString();
      const postgresBound = windowStart.replace('.000Z', '+00:00');
      expect(postgresBound.endsWith('+00:00')).toBe(true);
      harness.rules = [
        ruleFixture({
          id: 'rule-bound',
          rrule_definition: 'FREQ=DAILY;INTERVAL=1',
          anchor_starts_at: '2026-12-28T14:00:00.000Z',
          horizon_days: 2,
        }),
      ];
      harness.existingVisits = [
        {
          id: 'visit-bound',
          tenant_id: 'tenant-a',
          recurring_rule_id: 'rule-bound',
          starts_at: postgresBound,
        },
      ];

      const result = await materializeRecurringVisitsForAllTenants();
      expect(result.errors).toEqual([]);
      expect(harness.plannerExistingStarts.some((starts) => starts.includes(postgresBound))).toBe(
        true,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('continues keyset paging when the server returns fewer rows than the page size', async () => {
    harness.ruleServerLimit = 2;
    harness.rules = [
      ruleFixture({ id: 'rule-a', horizon_days: 3 }),
      ruleFixture({ id: 'rule-b', horizon_days: 3 }),
      ruleFixture({ id: 'rule-c', horizon_days: 3 }),
    ];

    const result = await materializeRecurringVisitsForAllTenants();
    expect(result.errors).toEqual([]);
    expect(result.rules).toBe(3);
    expect(new Set(harness.visitInserts.map((row) => row.recurring_rule_id))).toEqual(
      new Set(['rule-a', 'rule-b', 'rule-c']),
    );
    expect(harness.ruleQueries.map((query) => query.afterId)).toEqual([null, 'rule-b', 'rule-c']);
  });

  it('falls back to one-row inserts after a conflicting batch insert', async () => {
    harness.visitInsertShouldConflict = true;
    harness.rules = [ruleFixture({ id: 'rule-conflict', horizon_days: 3 })];

    const result = await materializeRecurringVisitsForAllTenants();
    expect(result.errors).toEqual([]);
    expect(harness.visitInsertCalls.some((call) => call.batch)).toBe(true);
    expect(harness.visitInsertCalls.some((call) => !call.batch)).toBe(true);
    expect(harness.visitInserts.length).toBeGreaterThan(0);
    expect(result.inserted).toBe(harness.visitInserts.length);
  });

  it('falls back to one-row inserts after a failed batch insert', async () => {
    harness.visitInsertBatchError = { message: 'batch insert failed' };
    harness.rules = [ruleFixture({ id: 'rule-batch-fail', horizon_days: 3 })];

    const result = await materializeRecurringVisitsForAllTenants();
    expect(result.errors).toEqual([]);
    expect(harness.visitInsertCalls.some((call) => call.batch)).toBe(true);
    expect(harness.visitInsertCalls.filter((call) => !call.batch).length).toBe(
      harness.visitInserts.length,
    );
    expect(result.inserted).toBe(harness.visitInserts.length);
  });

  it('retries a failed saved-crew lookup on the next rule and records each error', async () => {
    harness.crewLookupFailures = 2;
    harness.rules = [
      ruleFixture({ id: 'rule-crew-1', saved_crew_id: CREW, horizon_days: 3 }),
      ruleFixture({ id: 'rule-crew-2', saved_crew_id: CREW, horizon_days: 3 }),
    ];

    const result = await materializeRecurringVisitsForAllTenants();
    expect(harness.crewLookups).toBe(2);
    expect(result.errors).toEqual([
      'rule-crew-1: crew lookup failed',
      'rule-crew-2: crew lookup failed',
    ]);
    expect(harness.visitInserts.length).toBeGreaterThan(0);
    expect(harness.assigneeInserts).toEqual([]);
  });
});
