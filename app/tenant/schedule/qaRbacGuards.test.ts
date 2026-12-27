import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  role: 'viewer' as 'owner' | 'viewer',
  permissions: new Set<string>(['schedule.view']),
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: harness.role,
    roleId: 'role-1',
  }),
}));
vi.mock('@/lib/auth/session', () => ({
  getAuthContext: async () => ({ user: { id: 'user-1' } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({ from: () => ({}) }),
}));
vi.mock('@/lib/tenant/resolveMembershipPermissions', () => ({
  resolveMembershipPermissions: async () => harness.permissions,
}));
vi.mock('@/lib/tenant/assertMembershipPermission', () => ({
  denyUnlessMembershipPermission: async (membership: { role: string }, key: string) => {
    if (membership.role === 'owner') return null;
    return harness.permissions.has(key)
      ? null
      : `You do not have permission to perform this action (${key}).`;
  },
}));

import { createRecurringVisitRuleAction } from '@/app/tenant/schedule/recurring/actions';
import { runFillSchedule, undoFillRun } from '@/app/tenant/schedule/fill/runFill';
import { assignSavedCrewAction } from '@/app/tenant/schedule/assignCrewAction';

describe('schedule write guards', () => {
  beforeEach(() => {
    harness.role = 'viewer';
    harness.permissions = new Set(['schedule.view']);
  });

  it('denies recurring create without schedule.manage', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('customer_id', 'cust-1');
    form.set('preset', 'weekly_mon');
    form.set('starts_at', '2026-06-01T09:00');
    await expect(createRecurringVisitRuleAction(form)).rejects.toThrow(/schedule\.manage/);
  });

  it('denies fill and undo without schedule.manage', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('scope', 'day');
    const fill = await runFillSchedule(form);
    expect(fill.error).toMatch(/schedule\.manage/);
    const undo = await undoFillRun('acme', '11111111-1111-4111-8111-111111111111');
    expect(undo.error).toMatch(/schedule\.manage/);
  });

  it('denies saved-crew assign for a viewer', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('visit_id', 'visit-1');
    form.set('crew_id', '22222222-2222-4222-8222-222222222222');
    const result = await assignSavedCrewAction({}, form);
    expect(result.error).toMatch(/owners and admins/i);
  });
});
