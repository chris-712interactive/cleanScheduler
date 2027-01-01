import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QUALITY_LOG_ERRORS } from '@/lib/visits/visitQualityEvents';

const harness = vi.hoisted(() => ({
  role: 'owner' as 'owner' | 'admin' | 'employee' | 'viewer',
  visit: { id: 'visit-1', customer_id: 'cust-1' } as { id: string; customer_id: string } | null,
  assignee: true,
  insertError: null as { code?: string; message: string } | null,
  inserted: null as Record<string, unknown> | null,
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: harness.role,
    roleId: null,
  }),
}));
vi.mock('@/lib/auth/session', () => ({
  getAuthContext: async () => ({ user: { id: 'owner-1' } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from(table: string) {
      const filters = new Map<string, string>();
      const builder = {
        select() {
          return builder;
        },
        eq(column: string, value: string) {
          filters.set(column, value);
          return builder;
        },
        maybeSingle: async () => {
          if (table === 'tenant_scheduled_visits') {
            if (filters.get('id') !== 'visit-1' || filters.get('tenant_id') !== 'tenant-1') {
              return { data: null, error: null };
            }
            return { data: harness.visit, error: null };
          }
          if (table === 'tenant_scheduled_visit_assignees') {
            return {
              data: harness.assignee ? { user_id: filters.get('user_id') } : null,
              error: null,
            };
          }
          return { data: null, error: null };
        },
        insert: async (row: Record<string, unknown>) => {
          harness.inserted = row;
          return { error: harness.insertError };
        },
      };
      return builder;
    },
  }),
}));

import { logVisitQualityEventAction, type QualityLogState } from './qualityEventActions';

const idle: QualityLogState = { status: 'idle' };

function form(kind: string | null, extras?: { visitId?: string; cleaner?: string }) {
  const data = new FormData();
  data.set('tenant_slug', 'acme');
  data.set('visit_id', extras?.visitId ?? 'visit-1');
  data.set('note', 'Missed the baseboards');
  if (kind) data.set('kind', kind);
  if (extras?.cleaner) data.set('cleaner_user_id', extras.cleaner);
  return data;
}

describe('log visit quality event feedback', () => {
  beforeEach(() => {
    harness.role = 'owner';
    harness.visit = { id: 'visit-1', customer_id: 'cust-1' };
    harness.assignee = true;
    harness.insertError = null;
    harness.inserted = null;
  });

  it('saves a complaint and returns a success message', async () => {
    await expect(
      logVisitQualityEventAction(idle, form('complaint', { cleaner: 'drew' })),
    ).resolves.toEqual({
      status: 'saved',
      message: 'Complaint saved.',
    });
    expect(harness.inserted).toMatchObject({
      tenant_id: 'tenant-1',
      visit_id: 'visit-1',
      customer_id: 'cust-1',
      cleaner_user_id: 'drew',
      kind: 'complaint',
      note: 'Missed the baseboards',
      created_by: 'owner-1',
    });
  });

  it('returns an error when the save fails and does not claim success', async () => {
    harness.insertError = { message: 'permission denied' };
    await expect(logVisitQualityEventAction(idle, form('reclean'))).resolves.toEqual({
      status: 'error',
      message: 'Could not save this re-clean. Try again.',
    });
  });

  it('returns a setup message when the quality table is missing', async () => {
    harness.insertError = { code: '42P01', message: 'relation does not exist' };
    await expect(logVisitQualityEventAction(idle, form('complaint'))).resolves.toEqual({
      status: 'error',
      message: QUALITY_LOG_ERRORS.unavailable,
    });
  });

  it('refuses a field employee and does not insert', async () => {
    harness.role = 'employee';
    await expect(logVisitQualityEventAction(idle, form('complaint'))).resolves.toEqual({
      status: 'error',
      message: QUALITY_LOG_ERRORS.forbidden,
    });
    expect(harness.inserted).toBeNull();
  });

  it('refuses a viewer without schedule.manage and does not insert', async () => {
    harness.role = 'viewer';
    await expect(logVisitQualityEventAction(idle, form('complaint'))).resolves.toEqual({
      status: 'error',
      message: QUALITY_LOG_ERRORS.forbidden,
    });
    expect(harness.inserted).toBeNull();
  });

  it('reports a missing visit and a missing kind', async () => {
    await expect(
      logVisitQualityEventAction(idle, form('complaint', { visitId: 'other-visit' })),
    ).resolves.toEqual({ status: 'error', message: QUALITY_LOG_ERRORS.missingVisit });
    await expect(logVisitQualityEventAction(idle, form(null))).resolves.toEqual({
      status: 'error',
      message: QUALITY_LOG_ERRORS.invalid,
    });
    expect(harness.inserted).toBeNull();
  });
});
