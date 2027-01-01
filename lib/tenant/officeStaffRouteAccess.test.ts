import { describe, expect, it } from 'vitest';
import { billingHubRedirectPath } from '@/lib/tenant/officeStaffRouteAccess';
import { buildTenantBillingNavItem } from '@/lib/tenant/buildTenantBillingNav';
import { defaultPermissionsForOfficeStaff } from '@/lib/tenant/permissionCatalog';

describe('billing hub access for billing.view without billing.manage', () => {
  it('sends invoice-only members to invoices while the workspace is open', () => {
    expect(
      billingHubRedirectPath({
        canManageBilling: false,
        canViewBilling: true,
        subscriptionLocked: false,
      }),
    ).toBe('/billing/invoices');
  });

  it('keeps invoice-only members on the paused billing screen when the workspace is locked', () => {
    expect(
      billingHubRedirectPath({
        canManageBilling: false,
        canViewBilling: true,
        subscriptionLocked: true,
      }),
    ).toBeNull();
  });

  it('points locked Billing nav at /billing so the pause screen is reachable', () => {
    const permissions = defaultPermissionsForOfficeStaff();
    expect(buildTenantBillingNavItem(permissions).href).toBe('/billing/invoices');
    expect(buildTenantBillingNavItem(permissions, { subscriptionLocked: true }).href).toBe(
      '/billing',
    );
  });
});
