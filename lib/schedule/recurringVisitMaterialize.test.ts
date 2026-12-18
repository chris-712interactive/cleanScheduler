import { beforeEach, describe, expect, it, vi } from 'vitest';

const CREW = '22222222-2222-4222-8222-222222222222';
const MEM_MARIA = '33333333-3333-4333-8333-333333333333';

const harness = vi.hoisted(() => ({
  enabled: true,
  assigneeInserts: [] as Array<Array<{ visit_id: string; user_id: string }>>,
  visitInserts: [] as Array<{ staffing_status?: string; recurring_rule_id: string }>,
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
        in() {
          return builder;
        },
        gte() {
          return builder;
        },
        lte() {
          return builder;
        },
        insert(row: unknown) {
          op = 'insert';
          payload = row;
          return builder;
        },
        maybeSingle: async () => run(),
        then(resolve: (value: unknown) => void, reject?: (reason: unknown) => void) {
          return Promise.resolve(run()).then(resolve, reject);
        },
      };

      function run() {
        if (table === 'recurring_appointment_rules') {
          return {
            data: [
              {
                id: 'rule-crew',
                tenant_id: 'tenant-a',
                customer_id: 'cust-1',
                property_id: null,
                quote_id: null,
                expected_amount_cents: null,
                title: 'Weekly',
                rrule_definition: 'FREQ=DAILY;INTERVAL=1',
                anchor_starts_at: new Date().toISOString(),
                visit_duration_minutes: 60,
                horizon_days: 3,
                is_active: true,
                saved_crew_id: CREW,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
              {
                id: 'rule-open',
                tenant_id: 'tenant-a',
                customer_id: 'cust-1',
                property_id: null,
                quote_id: null,
                expected_amount_cents: null,
                title: 'Open',
                rrule_definition: 'FREQ=DAILY;INTERVAL=1',
                anchor_starts_at: new Date().toISOString(),
                visit_duration_minutes: 60,
                horizon_days: 3,
                is_active: true,
                saved_crew_id: null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
            error: null,
          };
        }
        if (table === 'tenants') {
          return { data: [{ id: 'tenant-a', timezone: 'America/New_York' }], error: null };
        }
        if (table === 'tenant_scheduled_visits' && op === 'insert') {
          const row = payload as { staffing_status?: string; recurring_rule_id: string };
          harness.visitInserts.push(row);
          return { data: { id: `visit-${harness.visitInserts.length}` }, error: null };
        }
        if (
          table === 'tenant_scheduled_visits' ||
          table === 'recurring_appointment_occurrence_skips'
        ) {
          return { data: [], error: null };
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

import { materializeRecurringVisitsForAllTenants } from '@/lib/schedule/recurringVisitMaterialize';

describe('materializeRecurringVisitsForAllTenants saved crew', () => {
  beforeEach(() => {
    harness.enabled = true;
    harness.assigneeInserts = [];
    harness.visitInserts = [];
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
    expect(harness.assigneeInserts).toHaveLength(crewed.length);
    expect(
      harness.assigneeInserts.every((rows) => rows.length === 1 && rows[0]?.user_id === 'maria'),
    ).toBe(true);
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
