import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());

vi.mock('resend', () => ({
  Resend: class {
    emails = { send };
  },
}));

import {
  buildVisitSummaryBody,
  maybeSendVisitSummaryEmail,
  shouldSendVisitSummary,
} from '@/lib/email/visitSummaryEmail';

function queryResult(data: unknown, sink?: { inserts: string[] }) {
  const resolved = { data, error: null };
  const self: Record<string, unknown> = {};
  const proxy = new Proxy(self, {
    get(_target, prop) {
      if (prop === 'then') {
        return (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
          Promise.resolve(resolved).then(resolve, reject);
      }
      if (prop === 'maybeSingle' || prop === 'single') return () => Promise.resolve(resolved);
      return () => {
        if (prop === 'insert') sink?.inserts.push('insert');
        return proxy;
      };
    },
  });
  return proxy;
}

function adminStub(options: {
  logged?: boolean;
  inserts: string[];
  plan?: string;
  summaryEnabled?: boolean;
  photos?: { public_url: string; checklist_item_id: string | null; phase: string | null }[];
  queried?: string[];
}) {
  return {
    from(table: string) {
      options.queried?.push(table);
      if (table === 'tenant_billing_accounts') {
        return queryResult({
          platform_plan: options.plan ?? 'business',
          status: 'active',
          stripe_subscription_status: 'active',
        });
      }
      if (table === 'tenant_operational_settings') {
        return queryResult({ email_notify_visit_summary: options.summaryEnabled ?? true });
      }
      if (table === 'tenant_visit_customer_email_log') {
        return queryResult(options.logged ? { id: 'log-1' } : null, options);
      }
      if (table === 'customers') {
        return queryResult({
          customer_identities: { email: 'ada@example.com', phone: null },
          tenant_customer_profiles: { preferred_contact_method: 'email' },
        });
      }
      if (table === 'tenant_visit_checklist_state') {
        return queryResult({
          items: [{ id: 'item_1', label: 'Kitchen', done: true }],
        });
      }
      if (table === 'tenant_visit_proof_photos') return queryResult(options.photos ?? []);
      if (table === 'tenants') {
        return queryResult({
          name: 'Acme Cleaning',
          slug: 'acme',
          brand_color: '#006D77',
          logo_url: null,
          business_phone: null,
          business_email: 'office@acme.test',
          address_line1: '1 Main',
          city: 'Asheville',
          state: 'NC',
          postal_code: '28801',
        });
      }
      if (table === 'tenant_customer_portal_domains') return queryResult(null);
      return queryResult(null);
    },
  };
}

describe('visit summary email', () => {
  beforeEach(() => {
    send.mockReset();
    send.mockResolvedValue({ data: { id: 'email_1' }, error: null });
    vi.unstubAllEnvs();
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

  it('does not send a second summary for the same visit', async () => {
    expect(
      shouldSendVisitSummary({
        enabled: true,
        alreadyLogged: true,
        hasEmail: true,
        isConsultation: false,
      }),
    ).toBe(false);

    const inserts: string[] = [];
    const result = await maybeSendVisitSummaryEmail(adminStub({ logged: true, inserts }) as never, {
      tenantId: 'tenant-1',
      visitId: 'visit-1',
      customerId: 'cust-1',
      visitPurpose: 'service',
    });
    expect(result).toMatchObject({ sent: false, reason: 'already_sent' });
    expect(send).not.toHaveBeenCalled();
    expect(inserts).not.toContain('insert');
  });

  it('does not call the mail provider when outbound mail is suppressed', async () => {
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_APP_DOMAIN', 'dev.cleanscheduler.com');
    const inserts: string[] = [];
    const result = await maybeSendVisitSummaryEmail(adminStub({ inserts }) as never, {
      tenantId: 'tenant-1',
      visitId: 'visit-1',
      customerId: 'cust-1',
      visitPurpose: 'service',
    });
    expect(result).toMatchObject({ sent: false, reason: 'suppressed' });
    expect(send).not.toHaveBeenCalled();
    expect(inserts).not.toContain('insert');
  });

  it('stays off unless the workspace turns the summary on', async () => {
    const inserts: string[] = [];
    const result = await maybeSendVisitSummaryEmail(
      adminStub({ inserts, summaryEnabled: false }) as never,
      {
        tenantId: 'tenant-1',
        visitId: 'visit-1',
        customerId: 'cust-1',
        visitPurpose: 'service',
      },
    );
    expect(result).toMatchObject({ sent: false, reason: 'disabled' });
    expect(send).not.toHaveBeenCalled();
  });

  it('links photos on Pro and omits them on Business', async () => {
    const hidden = buildVisitSummaryBody({
      tenantName: 'Acme Cleaning',
      doneItems: [{ label: 'Kitchen' }],
      photos: [{ url: 'https://photos.example/kitchen.jpg', label: 'Kitchen (after)' }],
      sharePhotos: false,
    });
    expect(hidden.text).not.toContain('https://photos.example/kitchen.jpg');
    expect(hidden.htmlBody).not.toContain('https://photos.example/kitchen.jpg');

    const shared = buildVisitSummaryBody({
      tenantName: 'Acme Cleaning',
      doneItems: [{ label: 'Kitchen' }],
      photos: [{ url: 'https://photos.example/kitchen.jpg', label: 'Kitchen (after)' }],
      sharePhotos: true,
    });
    expect(shared.text).toContain('https://photos.example/kitchen.jpg');
    expect(shared.htmlBody).toContain('https://photos.example/kitchen.jpg');

    const businessQueries: string[] = [];
    await maybeSendVisitSummaryEmail(
      adminStub({
        inserts: [],
        plan: 'business',
        photos: [
          {
            public_url: 'https://photos.example/kitchen.jpg',
            checklist_item_id: 'item_1',
            phase: 'after',
          },
        ],
        queried: businessQueries,
      }) as never,
      {
        tenantId: 'tenant-1',
        visitId: 'visit-1',
        customerId: 'cust-1',
        visitPurpose: 'service',
      },
    );
    expect(businessQueries).not.toContain('tenant_visit_proof_photos');
    expect(send.mock.calls[0]?.[0]?.html ?? '').not.toContain('https://photos.example/kitchen.jpg');

    send.mockClear();
    await maybeSendVisitSummaryEmail(
      adminStub({
        inserts: [],
        plan: 'pro',
        photos: [
          {
            public_url: 'https://photos.example/kitchen.jpg',
            checklist_item_id: 'item_1',
            phase: 'after',
          },
        ],
      }) as never,
      {
        tenantId: 'tenant-1',
        visitId: 'visit-1',
        customerId: 'cust-1',
        visitPurpose: 'service',
      },
    );
    expect(String(send.mock.calls[0]?.[0]?.html ?? '')).toContain(
      'https://photos.example/kitchen.jpg',
    );
    expect(String(send.mock.calls[0]?.[0]?.text ?? '')).toContain('Kitchen (after)');
  });
});
