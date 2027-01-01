import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  role: 'viewer' as 'owner' | 'viewer',
  permissions: new Set<string>(['billing.view']),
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
vi.mock('@/lib/tenant/resolveMembershipPermissions', async () => {
  const actual = await vi.importActual('@/lib/tenant/resolveMembershipPermissions');
  return {
    ...(actual as object),
    resolveMembershipPermissions: async () => harness.permissions,
  };
});
vi.mock('@/lib/tenant/assertMembershipPermission', () => ({
  denyUnlessMembershipPermission: async (membership: { role: string }, key: string) => {
    if (membership.role === 'owner') return null;
    return harness.permissions.has(key)
      ? null
      : `You do not have permission to perform this action (${key}).`;
  },
  denyUnlessCustomerInvoiceManage: async () => {
    return harness.permissions.has('invoices.manage') || harness.permissions.has('billing.manage')
      ? null
      : 'You do not have permission to perform this action (invoices.manage).';
  },
}));

import {
  createTenantInvoiceAction,
  recordInvoicePaymentAction,
} from '@/lib/admin/tenantInvoiceActions';
import {
  sendTenantInvoiceEmailAction,
  sendTenantInvoiceReminderAction,
} from '@/app/tenant/billing/invoiceEmailActions';

describe('invoice write invoices.manage guards', () => {
  beforeEach(() => {
    harness.role = 'viewer';
    harness.permissions = new Set(['billing.view']);
  });

  it('blocks invoice create without invoices.manage', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('customer_id', 'cust-1');
    form.set('amount_dollars', '120');
    await expect(createTenantInvoiceAction(form)).rejects.toThrow(/invoices\.manage/);
  });

  it('blocks invoice email without invoices.manage', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('invoice_id', 'inv-1');
    await expect(sendTenantInvoiceEmailAction(form)).rejects.toThrow(/invoices\.manage/);
  });

  it('blocks invoice reminder without invoices.manage', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('invoice_id', 'inv-1');
    await expect(sendTenantInvoiceReminderAction(form)).rejects.toThrow(/invoices\.manage/);
  });

  it('blocks recording a payment without invoices.manage', async () => {
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('invoice_id', 'inv-1');
    form.set('amount_dollars', '20');
    form.set('method', 'cash');
    await expect(recordInvoicePaymentAction(form)).rejects.toThrow(
      /billing\.manage|invoices\.manage/,
    );
  });

  it('lets invoices.manage create without billing.manage', async () => {
    harness.permissions = new Set(['billing.view', 'invoices.manage']);
    const form = new FormData();
    form.set('tenant_slug', 'acme');
    form.set('customer_id', 'cust-1');
    form.set('amount_dollars', '120');
    await expect(createTenantInvoiceAction(form)).rejects.not.toThrow(/invoices\.manage/);
  });
});
