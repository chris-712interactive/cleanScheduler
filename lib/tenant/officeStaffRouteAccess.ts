import { redirect } from 'next/navigation';
import type { TenantMembership } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';

function normalizeBrowserPath(path: string): string {
  const base = path.split('?')[0]?.trim() || '/';
  if (base.length > 1 && base.endsWith('/')) {
    return base.slice(0, -1);
  }
  return base;
}

function isAccountSettingsPath(path: string): boolean {
  return path === '/settings/account' || path.startsWith('/settings/account/');
}

function isLeadsPath(path: string): boolean {
  return path === '/settings/website/leads' || path.startsWith('/settings/website/leads/');
}

/**
 * Page-level refusals that follow permission keys rather than the viewer base
 * role. Server actions keep their own checks.
 */
/** Stay on `/billing` when the workspace is locked so billing.view members do not bounce to invoices. */
export function billingHubRedirectPath(input: {
  canManageBilling: boolean;
  canViewBilling: boolean;
  subscriptionLocked: boolean;
}): string | null {
  if (input.canManageBilling) return null;
  if (input.subscriptionLocked) return null;
  if (input.canViewBilling) return '/billing/invoices';
  return null;
}

export async function enforceMembershipPermissionRoutes(
  membership: Pick<TenantMembership, 'tenantId' | 'role' | 'roleId'>,
  browserPathname: string | null | undefined,
  options?: { subscriptionLocked?: boolean },
): Promise<void> {
  const raw = browserPathname?.trim();
  if (!raw) return;

  const path = normalizeBrowserPath(raw);
  const permissions = await resolveMembershipPermissions(createAdminClient(), membership);

  if (isLeadsPath(path)) {
    if (!hasPermission(permissions, 'customers.view')) {
      redirect('/');
    }
    return;
  }

  if (path === '/settings' || path.startsWith('/settings/')) {
    if (isAccountSettingsPath(path)) return;
    if (!hasPermission(permissions, 'settings.view')) {
      redirect('/');
    }
    return;
  }

  if (path === '/reports' || path.startsWith('/reports/')) {
    if (
      !hasPermission(permissions, 'reports.view') &&
      !hasPermission(permissions, 'reports.export')
    ) {
      redirect('/');
    }
    return;
  }

  if (path === '/billing') {
    const next = billingHubRedirectPath({
      canManageBilling: hasPermission(permissions, 'billing.manage'),
      canViewBilling: hasPermission(permissions, 'billing.view'),
      subscriptionLocked: options?.subscriptionLocked === true,
    });
    if (next) redirect(next);
    return;
  }

  if (
    path === '/billing/payment-setup' ||
    path.startsWith('/billing/payment-setup/') ||
    path === '/billing/bank-connection' ||
    path.startsWith('/billing/bank-connection/')
  ) {
    if (!hasPermission(permissions, 'billing.manage')) {
      redirect(hasPermission(permissions, 'billing.view') ? '/billing/invoices' : '/');
    }
  }
}
