import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  role: 'viewer' as 'owner' | 'viewer',
  permissions: new Set<string>(['billing.view']),
}));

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
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({ from: () => ({}) }),
}));
vi.mock('@/lib/tenant/assertMembershipPermission', () => ({
  denyUnlessMembershipPermission: async (membership: { role: string }, key: string) => {
    if (membership.role === 'owner') return null;
    return harness.permissions.has(key)
      ? null
      : `You do not have permission to perform this action (${key}).`;
  },
}));

import { createInvoicePayCheckoutSessionAction } from '@/app/tenant/billing/invoiceCheckoutActions';
import { createCustomerSubscriptionCheckoutSessionAction } from '@/app/tenant/billing/customerSubscriptionCheckoutActions';

describe('checkout billing.manage guards', () => {
  beforeEach(() => {
    harness.role = 'viewer';
    harness.permissions = new Set(['billing.view']);
  });

  it('blocks invoice checkout without billing.manage', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('invoice_id', 'inv-1');
    await expect(createInvoicePayCheckoutSessionAction(form)).rejects.toThrow(/billing\.manage/);
  });

  it('blocks subscription checkout without billing.manage', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('customer_id', 'cust-1');
    form.set('service_plan_id', 'plan-1');
    await expect(createCustomerSubscriptionCheckoutSessionAction(form)).rejects.toThrow(
      /billing\.manage/,
    );
  });
});
