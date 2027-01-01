import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLATFORM_BILLING_PORTAL_DENIED } from '@/lib/billing/platformBillingAccess';

const portal = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_APP_ENV ??= 'local';
  process.env.NEXT_PUBLIC_APP_DOMAIN ??= 'lvh.me:3000';
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://example.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'anon-key';
  delete process.env.STRIPE_AUTOMATIC_TAX;
  return {
    role: 'owner' as 'owner' | 'admin' | 'employee' | 'viewer',
    permissions: [] as string[],
    create: vi.fn(),
    getStripe: vi.fn(),
  };
});

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'north.lvh.me:3000', 'x-forwarded-proto': 'https' }),
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    const error = new Error(`NEXT_REDIRECT ${url}`);
    throw error;
  },
}));

vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: '11111111-1111-4111-8111-111111111111',
    tenantSlug: 'north',
    tenantName: 'North',
    role: portal.role,
    roleId: 'role-1',
  }),
}));

vi.mock('@/lib/auth/session', () => ({
  getAuthContext: async () => ({ user: { email: 'owner@example.test' } }),
}));

vi.mock('@/lib/tenant/resolveMembershipPermissions', () => ({
  hasPermission: (permissions: ReadonlySet<string>, key: string) => permissions.has(key),
  resolveMembershipPermissions: async () => new Set(portal.permissions),
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: null,
            error: { code: '42P01', message: 'relation "founding_offers" does not exist' },
          }),
        }),
      }),
    }),
  }),
  createTenantPortalDbClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { stripe_customer_id: 'cus_tenant', stripe_subscription_id: 'sub_tenant' },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));

vi.mock('@/lib/stripe/server', () => ({
  getStripe: () => portal.getStripe(),
}));

import { openPlatformBillingPortal } from '@/app/tenant/billing/actions';

function form(): FormData {
  const data = new FormData();
  data.set('tenant_slug', 'north');
  return data;
}

describe('openPlatformBillingPortal', () => {
  afterEach(() => {
    portal.role = 'owner';
    portal.permissions = [];
    portal.create.mockReset();
    portal.getStripe.mockReset();
    delete process.env.STRIPE_AUTOMATIC_TAX;
    delete process.env.OUTBOUND_SUPPRESSED;
  });

  it('redirects a successful portal session to the Stripe URL', async () => {
    portal.getStripe.mockReturnValue({
      billingPortal: { sessions: { create: portal.create } },
      subscriptions: { retrieve: vi.fn(), update: vi.fn() },
    });
    portal.create.mockResolvedValue({ url: 'https://billing.stripe.com/p/session_test' });

    await expect(openPlatformBillingPortal(form())).rejects.toThrow(
      'NEXT_REDIRECT https://billing.stripe.com/p/session_test',
    );
    expect(portal.create).toHaveBeenCalledOnce();
    const params = portal.create.mock.calls[0]?.[0] as { customer: string; return_url: string };
    expect(params.customer).toBe('cus_tenant');
    expect(params.return_url.endsWith('/billing')).toBe(true);
  });

  it('does not call Stripe for a viewer', async () => {
    portal.role = 'viewer';
    portal.permissions = ['quotes.view'];

    await expect(openPlatformBillingPortal(form())).rejects.toThrow(
      encodeURIComponent(PLATFORM_BILLING_PORTAL_DENIED),
    );
    expect(portal.getStripe).not.toHaveBeenCalled();
  });

  it('does not call Stripe for a billing.view-only role', async () => {
    portal.role = 'employee';
    portal.permissions = ['billing.view'];

    await expect(openPlatformBillingPortal(form())).rejects.toThrow(
      encodeURIComponent(PLATFORM_BILLING_PORTAL_DENIED),
    );
    expect(portal.getStripe).not.toHaveBeenCalled();
  });

  it('lets an owner open the portal even without a permission row', async () => {
    portal.role = 'owner';
    portal.permissions = [];
    portal.getStripe.mockReturnValue({
      billingPortal: { sessions: { create: portal.create } },
      subscriptions: { retrieve: vi.fn(), update: vi.fn() },
    });
    portal.create.mockResolvedValue({ url: 'https://billing.stripe.com/p/session_owner' });

    await expect(openPlatformBillingPortal(form())).rejects.toThrow(
      'https://billing.stripe.com/p/session_owner',
    );
    expect(portal.create).toHaveBeenCalledOnce();
  });

  it('sends a real portal-create failure to the billing error page', async () => {
    portal.getStripe.mockReturnValue({
      billingPortal: { sessions: { create: portal.create } },
      subscriptions: { retrieve: vi.fn(), update: vi.fn() },
    });
    portal.create.mockRejectedValue(new Error('stripe down'));

    await expect(openPlatformBillingPortal(form())).rejects.toThrow(
      'Could%20not%20open%20billing%20portal',
    );
    await expect(openPlatformBillingPortal(form())).rejects.not.toThrow('billing.stripe.com');
  });
});
