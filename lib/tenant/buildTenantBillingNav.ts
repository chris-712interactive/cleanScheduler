import type { NavItem } from '@/components/portal/types';
import { CUSTOMER_AR_NAV_LINKS } from '@/lib/tenant/customerBillingNav';

import type { PermissionKey } from '@/lib/tenant/permissionCatalog';
import { hasPermission } from '@/lib/tenant/resolveMembershipPermissions';

const BILLING_MANAGE_HREFS = new Set(['/billing/bank-connection', '/billing/payment-setup']);

/** Billing sidebar item with customer AR sub-links. */
export function buildTenantBillingNavItem(
  permissions?: ReadonlySet<PermissionKey>,
  options?: { subscriptionLocked?: boolean },
): NavItem {
  const invoiceOnly =
    Boolean(permissions) &&
    hasPermission(permissions!, 'billing.view') &&
    !hasPermission(permissions!, 'billing.manage') &&
    options?.subscriptionLocked !== true;

  const children: NavItem[] = CUSTOMER_AR_NAV_LINKS.filter(({ href }) => {
    if (!permissions) return true;
    if (BILLING_MANAGE_HREFS.has(href)) {
      return hasPermission(permissions, 'billing.manage');
    }
    return (
      hasPermission(permissions, 'billing.view') || hasPermission(permissions, 'billing.manage')
    );
  }).map(({ href, label }) => ({
    label,
    href,
    icon: 'billing' as const,
  }));

  return {
    label: 'Billing',
    href: invoiceOnly ? '/billing/invoices' : '/billing',
    icon: 'billing',
    children,
  };
}
