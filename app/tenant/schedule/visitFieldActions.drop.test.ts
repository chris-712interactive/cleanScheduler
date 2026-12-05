import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  redirectUrl: '',
  notify: vi.fn(async (admin: unknown, params: unknown) => {
    void admin;
    void params;
    return { emailed: 1 };
  }),
  role: 'employee' as 'employee' | 'owner',
  userId: 'cleaner-1',
  visit: {
    id: 'visit-1',
    status: 'scheduled',
    checked_in_at: null as string | null,
    customer_id: 'customer-1',
    property_id: null,
    quote_id: null,
    expected_amount_cents: null,
    title: 'Deep clean',
    visit_purpose: 'service',
    notes: null,
    consultation_intake: null,
  } as null | {
    id: string;
    status: string;
    checked_in_at: string | null;
    customer_id: string;
    property_id: null;
    quote_id: null;
    expected_amount_cents: null;
    title: string;
    visit_purpose: string;
    notes: null;
    consultation_intake: null;
  },
  assignees: ['cleaner-1'] as string[],
  deleteError: null as { message: string } | null,
  assigneeReads: 0,
  forwardedProto: null as string | null,
  cookieSets: [] as Array<{ name: string; value: string; options: Record<string, unknown> }>,
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    harness.redirectUrl = url;
    throw new Error('NEXT_REDIRECT');
  },
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    set: (name: string, value: string, options: Record<string, unknown>) => {
      harness.cookieSets.push({ name, value, options });
    },
  }),
  headers: async () =>
    new Headers(harness.forwardedProto ? { 'x-forwarded-proto': harness.forwardedProto } : {}),
}));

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
  getAuthContext: async () => ({ user: { id: harness.userId } }),
}));

vi.mock('@/lib/email/timeOffNotifications', () => ({
  notifyOfficeOfCleanerVisitDrop: (admin: unknown, params: unknown) =>
    harness.notify(admin, params),
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from(table: string) {
      let op = 'select';
      const self: Record<string, unknown> = {};
      const proxy = new Proxy(self, {
        get(_target, prop) {
          if (prop === 'delete') {
            return () => {
              op = 'delete';
              return proxy;
            };
          }
          if (prop === 'update') {
            return () => {
              op = 'update';
              return proxy;
            };
          }
          if (prop === 'maybeSingle') {
            return async () => {
              if (table === 'tenant_scheduled_visits') {
                return {
                  data: harness.visit,
                  error: harness.visit ? null : { message: 'missing' },
                };
              }
              return { data: null, error: null };
            };
          }
          if (prop === 'then') {
            return (resolve: (value: unknown) => unknown) =>
              Promise.resolve(finish()).then(resolve);
          }
          return () => proxy;
        },
      });

      function finish() {
        if (table === 'tenant_scheduled_visit_assignees' && op === 'delete') {
          return harness.deleteError
            ? { data: null, error: harness.deleteError }
            : { data: null, error: null };
        }
        if (table === 'tenant_scheduled_visit_assignees' && op === 'select') {
          harness.assigneeReads += 1;
          if (harness.assigneeReads === 1) {
            return {
              data: harness.assignees.map((user_id) => ({ user_id })),
              error: null,
            };
          }
          return { data: [], error: null };
        }
        return { data: null, error: null };
      }

      return proxy;
    },
  }),
}));

import { dropAssignedVisitAction } from '@/app/tenant/schedule/visitFieldActions';
import { FIELD_EMPLOYEE_VISIT_DROPPED_COOKIE } from '@/lib/tenant/fieldEmployeeAccess';

function form() {
  const data = new FormData();
  data.set('tenant_slug', 'acme');
  data.set('visit_id', 'visit-1');
  return data;
}

describe('dropAssignedVisitAction', () => {
  beforeEach(() => {
    harness.notify.mockReset();
    harness.notify.mockResolvedValue({ emailed: 1 });
    harness.redirectUrl = '';
    harness.role = 'employee';
    harness.userId = 'cleaner-1';
    harness.visit = {
      id: 'visit-1',
      status: 'scheduled',
      checked_in_at: null,
      customer_id: 'customer-1',
      property_id: null,
      quote_id: null,
      expected_amount_cents: null,
      title: 'Deep clean',
      visit_purpose: 'service',
      notes: null,
      consultation_intake: null,
    };
    harness.assignees = ['cleaner-1'];
    harness.deleteError = null;
    harness.assigneeReads = 0;
    harness.forwardedProto = null;
    harness.cookieSets = [];
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'local');
  });

  it('emails the office and redirects to today even when mail throws', async () => {
    await expect(dropAssignedVisitAction({}, form())).rejects.toThrow('NEXT_REDIRECT');
    expect(harness.redirectUrl).toBe('/schedule?employee=me&view=today&dropped=1');
    expect(harness.cookieSets).toEqual([
      {
        name: FIELD_EMPLOYEE_VISIT_DROPPED_COOKIE,
        value: 'visit-1',
        options: {
          httpOnly: true,
          sameSite: 'lax',
          secure: false,
          path: '/',
          maxAge: 30,
        },
      },
    ]);
    expect(harness.notify).toHaveBeenCalledTimes(1);
    expect(harness.notify.mock.calls[0]?.[1]).toMatchObject({
      tenantId: 'tenant-1',
      visitId: 'visit-1',
      cleanerUserId: 'cleaner-1',
    });

    harness.assigneeReads = 0;
    harness.redirectUrl = '';
    harness.notify.mockRejectedValueOnce(new Error('resend down'));
    await expect(dropAssignedVisitAction({}, form())).rejects.toThrow('NEXT_REDIRECT');
    expect(harness.redirectUrl).toContain('view=today');
    expect(harness.redirectUrl).not.toContain('access=visit');
  });

  it('marks the drop cookie secure on a hosted production request', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'prod');
    harness.forwardedProto = 'http';
    await expect(dropAssignedVisitAction({}, form())).rejects.toThrow('NEXT_REDIRECT');
    expect(harness.cookieSets[0]?.options.secure).toBe(true);
    expect(harness.cookieSets[0]?.options.domain).toBeUndefined();
  });

  it('does not email when the save is refused or the cleaner is not assigned', async () => {
    harness.role = 'owner';
    const office = await dropAssignedVisitAction({}, form());
    expect(office.error).toMatch(/assigned cleaner/);

    harness.role = 'employee';
    harness.assigneeReads = 0;
    harness.assignees = ['other-1'];
    const stranger = await dropAssignedVisitAction({}, form());
    expect(stranger.error).toMatch(/assigned cleaner/);

    harness.assigneeReads = 0;
    harness.assignees = ['cleaner-1'];
    harness.deleteError = { message: 'locked' };
    const failed = await dropAssignedVisitAction({}, form());
    expect(failed.error).toBe('locked');
    expect(harness.notify).not.toHaveBeenCalled();
  });
});
