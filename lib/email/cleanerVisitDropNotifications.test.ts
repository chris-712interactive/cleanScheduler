import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());

vi.mock('resend', () => ({
  Resend: class {
    emails = { send };
  },
}));

import { notifyOfficeOfCleanerVisitDrop } from '@/lib/email/timeOffNotifications';

const tenantRow = {
  slug: 'acme',
  name: 'Acme Cleaning',
  timezone: 'America/Chicago',
  business_email: 'office@acme.test',
  business_phone: null,
  brand_color: null,
  logo_url: null,
  address_line1: null,
  city: null,
  state: null,
  postal_code: null,
  country: 'US',
  work_week_days: null,
  work_day_start: null,
  work_day_end: null,
  work_day_hours: null,
};

const visitRow = {
  id: 'visit-1',
  title: 'Deep clean <script>',
  starts_at: '2026-06-08T14:00:00.000Z',
  ends_at: '2026-06-08T16:00:00.000Z',
  customer_id: 'customer-1',
};

function queryResult(data: unknown, single: unknown = data) {
  const self: Record<string, unknown> = {};
  const proxy = new Proxy(self, {
    get(_target, prop) {
      if (prop === 'then') {
        return (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
          Promise.resolve({ data, error: null }).then(resolve, reject);
      }
      if (prop === 'maybeSingle' || prop === 'single') {
        return () => Promise.resolve({ data: single, error: null });
      }
      return () => proxy;
    },
  });
  return proxy;
}

function adminStub(options?: {
  suppressed?: boolean;
  displayName?: string;
  workspaceName?: string;
  missingVisit?: boolean;
  customerName?: string;
}) {
  return {
    from(table: string) {
      if (table === 'tenant_memberships') {
        return queryResult([{ user_id: 'owner-1', is_active: true }]);
      }
      if (table === 'user_profiles') {
        return queryResult({ display_name: options?.displayName ?? 'Casey Cleaner' });
      }
      if (table === 'tenants') {
        return queryResult({ ...tenantRow, name: options?.workspaceName ?? tenantRow.name });
      }
      if (table === 'tenant_onboarding_profiles') {
        return queryResult({ owner_email: 'owner@example.com', company_email: null });
      }
      if (table === 'tenant_email_suppressions') {
        return queryResult(options?.suppressed ? { id: 'sup-1' } : null);
      }
      if (table === 'tenant_scheduled_visits') {
        return queryResult(options?.missingVisit ? null : visitRow);
      }
      if (table === 'customers') {
        return queryResult({
          customer_identities: {
            first_name: options?.customerName ?? 'Sam',
            last_name: 'Lee',
            full_name: null,
          },
        });
      }
      return queryResult(null);
    },
    auth: {
      admin: {
        getUserById: async (userId: string) => ({
          data: {
            user: {
              email: userId === 'cleaner-1' ? 'casey@example.com' : 'owner@example.com',
            },
          },
          error: null,
        }),
      },
    },
  };
}

const drop = {
  tenantId: 'tenant-1',
  visitId: 'visit-1',
  cleanerUserId: 'cleaner-1',
};

describe('cleaner visit drop email', () => {
  beforeEach(() => {
    send.mockReset();
    send.mockResolvedValue({ data: { id: 'email_1' }, error: null });
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'office@example.com';
    process.env.NEXT_PUBLIC_APP_ENV = 'local';
    process.env.NEXT_PUBLIC_APP_DOMAIN = 'lvh.me';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
    delete process.env.OUTBOUND_SUPPRESSED;
    delete process.env.VERCEL_ENV;
  });

  it('emails the office once with the visit window in the tenant timezone', async () => {
    const result = await notifyOfficeOfCleanerVisitDrop(adminStub() as never, drop);
    expect(result.emailed).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0]?.[0] as { to: string; subject: string; html: string };
    expect(payload.to).toBe('owner@example.com');
    expect(payload.to).not.toBe('casey@example.com');
    expect(payload.subject).toBe('Acme Cleaning: Casey Cleaner dropped a visit');
    expect(payload.html).toContain('Monday, June 8 at 9:00 AM');
    expect(payload.html).toContain('11:00 AM');
    expect(payload.html).toContain('Sam Lee');
    expect(payload.html).toContain('Deep clean &lt;script&gt;');
    expect(payload.html).not.toContain('<script>');
    const key = send.mock.calls[0]?.[1].idempotencyKey as string;
    expect(key).toMatch(/^cleaner-visit-drop-/);

    await notifyOfficeOfCleanerVisitDrop(adminStub() as never, drop);
    expect(send.mock.calls[1]?.[1].idempotencyKey).toBe(key);
  });

  it('keeps a display name with a newline on one subject line', async () => {
    await notifyOfficeOfCleanerVisitDrop(
      adminStub({
        displayName: 'Casey\r\nBcc: evil@example.com',
        customerName: 'Sam "Q"',
      }) as never,
      drop,
    );
    const payload = send.mock.calls[0]?.[0] as { subject: string; html: string };
    expect(payload.subject).not.toMatch(/[\r\n\u0000]/);
    expect(payload.subject).toContain('Casey Bcc: evil@example.com');
    expect(payload.html).toContain('Sam &quot;Q&quot;');
    expect(payload.html).not.toContain('Sam "Q"');
  });

  it('does not email a suppressed office address or a missing visit', async () => {
    const blocked = await notifyOfficeOfCleanerVisitDrop(
      adminStub({ suppressed: true }) as never,
      drop,
    );
    expect(blocked.emailed).toBe(0);
    const missing = await notifyOfficeOfCleanerVisitDrop(
      adminStub({ missingVisit: true }) as never,
      drop,
    );
    expect(missing.emailed).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not call Resend when outbound mail is suppressed', async () => {
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_APP_DOMAIN', 'dev.cleanscheduler.com');
    const suppressed = await notifyOfficeOfCleanerVisitDrop(adminStub() as never, drop);
    expect(suppressed.emailed).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
});
