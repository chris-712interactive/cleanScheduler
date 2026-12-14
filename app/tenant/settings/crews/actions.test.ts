import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  role: 'owner' as string,
  tenantId: 'tenant-a',
  enabled: true,
  plan: 'business',
  gateMessage: 'This feature is included in the Business plan. Upgrade your plan to use it.',
  writes: [] as Array<{
    table: string;
    op: string;
    payload: unknown;
    filters: Record<string, unknown>;
  }>,
  memberships: [] as Array<{ id: string; tenant_id: string; is_active: boolean }>,
  crews: [] as Array<{ id: string; tenant_id: string }>,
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

vi.mock('@/lib/billing/entitlements', () => ({
  resolveTenantRoutingPlan: async () => harness.plan,
  isRoutingFeatureEnabled: () => harness.enabled,
  routingFeatureMessage: () => harness.gateMessage,
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const state: { op: string; payload: unknown; ids: string[] | null } = {
        op: 'select',
        payload: null,
        ids: null,
      };
      const finish = () => {
        if (state.op !== 'select') {
          harness.writes.push({
            table,
            op: state.op,
            payload: state.payload,
            filters: { ...filters },
          });
        }
        if (state.op === 'insert' && table === 'tenant_crews') {
          return { data: { id: 'crew-new' }, error: null };
        }
        if (state.op === 'update' || state.op === 'delete') {
          const sameTenant = filters.tenant_id === harness.tenantId;
          const knownCrew =
            table !== 'tenant_crews' ||
            !filters.id ||
            harness.crews.some(
              (crew) => crew.id === filters.id && crew.tenant_id === filters.tenant_id,
            );
          return {
            data: sameTenant && knownCrew ? { id: filters.id ?? 'crew-new' } : null,
            error: null,
          };
        }
        if (table === 'tenant_memberships') {
          const rows = harness.memberships.filter((row) => {
            if (filters.tenant_id && row.tenant_id !== filters.tenant_id) return false;
            if (filters.is_active === true && !row.is_active) return false;
            if (state.ids && !state.ids.includes(row.id)) return false;
            return true;
          });
          return { data: rows.map((row) => ({ id: row.id })), error: null };
        }
        if (table === 'tenant_crews') {
          const row = harness.crews.find(
            (crew) => crew.id === filters.id && crew.tenant_id === filters.tenant_id,
          );
          return { data: row ? { id: row.id } : null, error: null };
        }
        return { data: [], error: null };
      };
      const builder = {
        select() {
          return builder;
        },
        insert(payload: unknown) {
          state.op = 'insert';
          state.payload = payload;
          return builder;
        },
        update(payload: unknown) {
          state.op = 'update';
          state.payload = payload;
          return builder;
        },
        delete() {
          state.op = 'delete';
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
        order() {
          return builder;
        },
        maybeSingle: async () => finish(),
        then(resolve: (value: unknown) => void, reject?: (reason: unknown) => void) {
          return Promise.resolve(finish()).then(resolve, reject);
        },
      };
      return builder;
    },
  }),
}));

import {
  createSavedCrewAction,
  setSavedCrewActiveAction,
  setSavedCrewMembersAction,
} from '@/app/tenant/settings/crews/actions';

const CREW_A = '22222222-2222-4222-8222-222222222222';
const MEM_A = '33333333-3333-4333-8333-333333333333';
const MEM_B = '44444444-4444-4444-8444-444444444444';

function form(fields: Record<string, string | string[]>) {
  const data = new FormData();
  data.set('tenant_slug', 'acme');
  for (const [key, value] of Object.entries(fields)) {
    if (Array.isArray(value)) {
      for (const item of value) data.append(key, item);
    } else {
      data.set(key, value);
    }
  }
  return data;
}

describe('saved crew settings actions', () => {
  beforeEach(() => {
    harness.role = 'owner';
    harness.tenantId = 'tenant-a';
    harness.enabled = true;
    harness.plan = 'business';
    harness.writes = [];
    harness.memberships = [
      { id: MEM_A, tenant_id: 'tenant-a', is_active: true },
      { id: MEM_B, tenant_id: 'tenant-b', is_active: true },
    ];
    harness.crews = [{ id: CREW_A, tenant_id: 'tenant-a' }];
  });

  it('rejects an employee before writing', async () => {
    harness.role = 'employee';
    const result = await createSavedCrewAction({}, form({ name: 'Team A', color: 'teal' }));
    expect(result.error).toMatch(/owners and admins/i);
    expect(harness.writes).toEqual([]);
  });

  it('rejects a viewer and a Starter plan', async () => {
    harness.role = 'viewer';
    const viewer = await createSavedCrewAction({}, form({ name: 'Team A' }));
    expect(viewer.error).toMatch(/owners and admins/i);

    harness.role = 'admin';
    harness.enabled = false;
    const blocked = await createSavedCrewAction({}, form({ name: 'Team A' }));
    expect(blocked.error).toBe(harness.gateMessage);
    expect(harness.writes).toEqual([]);
  });

  it('creates the crew on the signed-in workspace only', async () => {
    const result = await createSavedCrewAction(
      {},
      form({ name: '  Team   A ', color: 'teal', membership_id: [MEM_A] }),
    );
    expect(result.success).toBe(true);
    const crewInsert = harness.writes.find((write) => write.table === 'tenant_crews');
    expect(crewInsert?.payload).toMatchObject({
      tenant_id: 'tenant-a',
      name: 'Team A',
      color: 'teal',
      is_active: true,
    });
    const memberInsert = harness.writes.find((write) => write.table === 'tenant_crew_members');
    expect(memberInsert?.payload).toEqual([
      { crew_id: 'crew-new', membership_id: MEM_A, tenant_id: 'tenant-a' },
    ]);
  });

  it('refuses a membership from another workspace', async () => {
    const result = await setSavedCrewMembersAction(
      {},
      form({ crew_id: CREW_A, membership_id: [MEM_B] }),
    );
    expect(result.error).toMatch(/this workspace/i);
    expect(harness.writes).toEqual([]);
  });

  it('archives only the crew in this workspace', async () => {
    const result = await setSavedCrewActiveAction(
      {},
      form({ crew_id: CREW_A, is_active: 'false' }),
    );
    expect(result.success).toBe(true);
    expect(harness.writes).toEqual([
      {
        table: 'tenant_crews',
        op: 'update',
        payload: { is_active: false },
        filters: { tenant_id: 'tenant-a', id: CREW_A },
      },
    ]);
  });

  it('does not archive a crew id that belongs to another workspace', async () => {
    harness.crews = [{ id: CREW_A, tenant_id: 'tenant-b' }];
    const result = await setSavedCrewActiveAction(
      {},
      form({ crew_id: CREW_A, is_active: 'false' }),
    );
    expect(result.error).toMatch(/not found/i);
  });
});
