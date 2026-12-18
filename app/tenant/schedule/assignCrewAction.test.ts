import { beforeEach, describe, expect, it, vi } from 'vitest';

const CREW = '22222222-2222-4222-8222-222222222222';
const OTHER = '55555555-5555-4555-8555-555555555555';
const MEM_MARIA = '33333333-3333-4333-8333-333333333333';
const MEM_JO = '44444444-4444-4444-8444-444444444444';

const harness = vi.hoisted(() => ({
  role: 'owner' as string,
  tenantId: 'tenant-a',
  enabled: true,
  gateMessage: 'This feature is included in the Business plan. Upgrade your plan to use it.',
  applyCalls: [] as string[][],
  seriesAssigns: [] as Array<{ tenantId: string; ruleId: string; crewId: string }>,
  recurringRuleId: 'rule-1' as string | null,
  crews: [] as Array<{ id: string; tenant_id: string; is_active: boolean }>,
  links: [] as Array<{ crew_id: string; membership_id: string; tenant_id: string }>,
  memberships: [] as Array<{ id: string; tenant_id: string; user_id: string; is_active: boolean }>,
}));

vi.mock('next/cache', () => ({
  revalidatePath: () => {},
}));

vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: harness.tenantId,
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: harness.role,
    roleId: null,
  }),
}));

vi.mock('@/lib/auth/session', () => ({
  getAuthContext: async () => ({ user: { id: 'actor-1' } }),
}));

vi.mock('@/lib/billing/entitlements', () => ({
  resolveTenantRoutingPlan: async () => (harness.enabled ? 'business' : 'starter'),
  isRoutingFeatureEnabled: () => harness.enabled,
  routingFeatureMessage: () => harness.gateMessage,
}));

vi.mock('@/lib/schedule/memberScheduleProfile', () => ({
  loadTenantTimezone: async () => 'America/New_York',
}));

vi.mock('@/lib/schedule/loadCleanerScheduleVisits', () => ({
  loadCleanerScheduleVisitSnapshots: async () => ({ ok: true, visits: [] }),
}));

vi.mock('@/lib/email/notifyCleanerScheduleChanges', () => ({
  queueCleanerScheduleNotice: () => {},
}));

vi.mock('@/lib/schedule/seriesSavedCrew', () => ({
  assignSavedCrewToSeries: async (
    _admin: unknown,
    params: { tenantId: string; ruleId: string; crewId: string },
  ) => {
    harness.seriesAssigns.push(params);
    return {
      ok: true as const,
      visitIds: ['visit-1'],
      assigneeUserIds: ['maria', 'jo'],
      changed: true,
      columnStored: true,
    };
  },
}));

vi.mock('@/lib/schedule/applyVisitAssignees', () => ({
  applyVisitAssignees: async (_admin: unknown, params: { assigneeUserIds: string[] }) => {
    harness.applyCalls.push([...params.assigneeUserIds]);
    return {
      ok: true as const,
      assignees: params.assigneeUserIds.map((userId) => ({
        userId,
        displayName: userId,
        avatarUrl: null,
      })),
      assigneeUserIds: params.assigneeUserIds,
    };
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const state: { ids: string[] | null } = { ids: null };
      const finish = (list: boolean) => {
        if (table === 'tenant_crews') {
          const row = harness.crews.find(
            (crew) => crew.id === filters.id && crew.tenant_id === filters.tenant_id,
          );
          return { data: row ? { id: row.id, is_active: row.is_active } : null, error: null };
        }
        if (table === 'tenant_crew_members') {
          const rows = harness.links.filter(
            (link) => link.crew_id === filters.crew_id && link.tenant_id === filters.tenant_id,
          );
          return { data: rows.map((link) => ({ membership_id: link.membership_id })), error: null };
        }
        if (table === 'tenant_scheduled_visits') {
          const row = harness.recurringRuleId
            ? { id: 'visit-1', recurring_rule_id: harness.recurringRuleId }
            : null;
          return {
            data: list ? (row ? [row] : []) : row,
            error: null,
          };
        }
        if (table === 'tenant_memberships') {
          const rows = harness.memberships.filter((row) => {
            if (row.tenant_id !== filters.tenant_id) return false;
            if (state.ids && !state.ids.includes(row.id)) return false;
            return true;
          });
          return {
            data: rows.map((row) => ({ user_id: row.user_id, is_active: row.is_active })),
            error: null,
          };
        }
        return { data: null, error: null };
      };
      const builder = {
        select() {
          return builder;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        in(_column: string, values: string[]) {
          state.ids = values;
          return builder;
        },
        is() {
          return builder;
        },
        gte() {
          return builder;
        },
        maybeSingle: async () => finish(false),
        then(resolve: (value: unknown) => void, reject?: (reason: unknown) => void) {
          return Promise.resolve(finish(true)).then(resolve, reject);
        },
      };
      return builder;
    },
  }),
}));

import { assignSavedCrewAction } from '@/app/tenant/schedule/assignCrewAction';

function form(fields: Record<string, string>) {
  const data = new FormData();
  data.set('tenant_slug', 'acme');
  data.set('visit_id', 'visit-1');
  data.set('crew_id', CREW);
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe('assignSavedCrewAction', () => {
  beforeEach(() => {
    harness.role = 'owner';
    harness.tenantId = 'tenant-a';
    harness.enabled = true;
    harness.gateMessage =
      'This feature is included in the Business plan. Upgrade your plan to use it.';
    harness.applyCalls = [];
    harness.seriesAssigns = [];
    harness.recurringRuleId = 'rule-1';
    harness.crews = [{ id: CREW, tenant_id: 'tenant-a', is_active: true }];
    harness.links = [
      { crew_id: CREW, membership_id: MEM_MARIA, tenant_id: 'tenant-a' },
      { crew_id: CREW, membership_id: MEM_JO, tenant_id: 'tenant-a' },
    ];
    harness.memberships = [
      { id: MEM_MARIA, tenant_id: 'tenant-a', user_id: 'maria', is_active: true },
      { id: MEM_JO, tenant_id: 'tenant-a', user_id: 'jo', is_active: true },
    ];
  });

  it('rejects employees and a plan without multi-cleaner dispatch', async () => {
    harness.role = 'employee';
    const employee = await assignSavedCrewAction({}, form({}));
    expect(employee.error).toMatch(/owners and admins/i);

    harness.role = 'owner';
    harness.enabled = false;
    harness.gateMessage =
      'This subscription is paused. Resume it from Billing to use routing again.';
    const paused = await assignSavedCrewAction({}, form({}));
    expect(paused.error).toBe(harness.gateMessage);
    expect(harness.applyCalls).toEqual([]);
  });

  it('does not assign a crew from another workspace', async () => {
    harness.crews = [{ id: OTHER, tenant_id: 'tenant-b', is_active: true }];
    const result = await assignSavedCrewAction({}, form({ crew_id: OTHER }));
    expect(result.error).toMatch(/not found/i);
    expect(harness.applyCalls).toEqual([]);
  });

  it('copies the active members at assign time and leaves that list alone', async () => {
    const result = await assignSavedCrewAction({}, form({}));
    expect(result.success).toBe(true);
    expect(result.visitPatch?.assigneeUserIds).toEqual(['maria', 'jo']);
    expect(harness.applyCalls).toEqual([['maria', 'jo']]);

    harness.memberships[1] = {
      id: MEM_JO,
      tenant_id: 'tenant-a',
      user_id: 'someone-else',
      is_active: false,
    };
    expect(harness.applyCalls).toEqual([['maria', 'jo']]);

    const again = await assignSavedCrewAction({}, form({}));
    expect(again.visitPatch?.assigneeUserIds).toEqual(['maria']);
    expect(harness.applyCalls).toEqual([['maria', 'jo'], ['maria']]);
  });

  it('skips inactive members and refuses an archived crew', async () => {
    harness.memberships[1]!.is_active = false;
    const active = await assignSavedCrewAction({}, form({}));
    expect(active.visitPatch?.assigneeUserIds).toEqual(['maria']);

    harness.crews[0]!.is_active = false;
    harness.applyCalls = [];
    const archived = await assignSavedCrewAction({}, form({}));
    expect(archived.error).toMatch(/not found/i);
    expect(harness.applyCalls).toEqual([]);
  });

  it('assigns the saved crew to the whole series and its future visits', async () => {
    const result = await assignSavedCrewAction({}, form({ edit_scope: 'future' }));
    expect(result.success).toBe(true);
    expect(result.visitPatch?.assigneeUserIds).toEqual(['maria', 'jo']);
    expect(harness.applyCalls).toEqual([]);
    expect(harness.seriesAssigns).toEqual([
      { tenantId: 'tenant-a', ruleId: 'rule-1', crewId: CREW },
    ]);
  });

  it('does not change a visit that is not on a series', async () => {
    harness.recurringRuleId = null;
    const result = await assignSavedCrewAction({}, form({ edit_scope: 'future' }));
    expect(result.error).toMatch(/not part of a repeating series/i);
    expect(harness.seriesAssigns).toEqual([]);
    expect(harness.applyCalls).toEqual([]);
  });
});
