import { redirect } from 'next/navigation';
import type { NavItem } from '@/components/portal/types';
import type { TenantRole } from '@/lib/auth/types';
import { teamRoleLabel } from '@/lib/tenant/teamMemberDisplay';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const FIELD_EMPLOYEE_SCHEDULE_ADMIN_PREFIXES = [
  '/schedule/new',
  '/schedule/recurring',
  '/schedule/import',
  '/schedule/reschedule-requests',
  '/schedule/time-off-requests',
  '/schedule/hours-requests',
  '/schedule/map',
  '/schedule/starts',
  '/schedule/drive-time',
];

export function isFieldEmployeeRole(role: TenantRole): boolean {
  return role === 'employee';
}

export function fieldEmployeeHomePath(): string {
  return '/schedule?employee=me&view=today';
}

/** Short-lived marker so the visit page does not replace a successful drop with the access redirect. */
export const FIELD_EMPLOYEE_VISIT_DROPPED_COOKIE = 'cs_visit_dropped';

/**
 * Secure on hosted HTTPS (dev and prod run `next start` with an app env other
 * than `local`). Local HTTP, including the local-stack Playwright server,
 * stays insecure so Chromium stores the cookie. A forwarded `http` proto cannot
 * turn the flag off on those hosted deployments. No cookie domain is set.
 */
export function fieldEmployeeVisitDroppedCookieSecure(input: {
  nodeEnv: string | undefined;
  appEnv: string | undefined;
  forwardedProto: string | null | undefined;
}): boolean {
  if (input.nodeEnv === 'production' && input.appEnv !== 'local') return true;
  const proto = input.forwardedProto?.split(',')[0]?.trim().toLowerCase();
  return proto === 'https';
}

export const FIELD_EMPLOYEE_VISIT_DROPPED_MESSAGE =
  'You are off this visit. The office has been told.';

export function fieldEmployeeVisitDroppedPath(): string {
  return `${fieldEmployeeHomePath()}&dropped=1`;
}

export function fieldEmployeeAccountPath(): string {
  return '/settings/account';
}

/** Where field employees should land after sign-in (schedule when active, account when billing locked). */
export function fieldEmployeeLandingPath(subscriptionLocked: boolean): string {
  return subscriptionLocked ? fieldEmployeeAccountPath() : fieldEmployeeHomePath();
}

function normalizeBrowserPath(path: string): string {
  const base = path.split('?')[0]?.trim() || '/';
  if (base.length > 1 && base.endsWith('/')) {
    return base.slice(0, -1);
  }
  return base;
}

export function fieldEmployeeCanAccessBrowserPath(pathname: string): boolean {
  const path = normalizeBrowserPath(pathname);

  if (path === '/' || path === '/dashboard') {
    return false;
  }

  if (path === '/settings' || path.startsWith('/settings/')) {
    return path === '/settings/account';
  }

  for (const blocked of FIELD_EMPLOYEE_SCHEDULE_ADMIN_PREFIXES) {
    if (path === blocked || path.startsWith(`${blocked}/`)) {
      return false;
    }
  }

  if (path === '/schedule') {
    return true;
  }

  if (
    path === '/schedule/time-off' ||
    path === '/schedule/miles' ||
    path.startsWith('/schedule/miles/')
  ) {
    return true;
  }

  if (path.startsWith('/schedule/')) {
    const segment = path.slice('/schedule/'.length).split('/')[0] ?? '';
    return UUID_RE.test(segment);
  }

  return false;
}

export function enforceFieldEmployeeRouteAccess(
  role: TenantRole,
  browserPathname: string | null | undefined,
  options?: { subscriptionLocked?: boolean },
): void {
  if (!isFieldEmployeeRole(role)) return;

  const path = browserPathname?.trim() || '/';
  const subscriptionLocked = options?.subscriptionLocked === true;

  if (path === '/' || path === '') {
    redirect(fieldEmployeeLandingPath(subscriptionLocked));
  }

  if (path === '/settings') {
    redirect(fieldEmployeeAccountPath());
  }

  if (!fieldEmployeeCanAccessBrowserPath(path)) {
    redirect(`${fieldEmployeeHomePath()}&access=restricted`);
  }
}

export function buildFieldEmployeeNavItems(): NavItem[] {
  return [
    { label: 'Schedule', href: fieldEmployeeHomePath(), icon: 'schedule' },
    { label: 'Time off', href: '/schedule/time-off', icon: 'visits' },
    { label: 'Account', href: '/settings/account', icon: 'settings' },
  ];
}

export function buildFieldEmployeeBottomNavItems(): NavItem[] {
  return buildFieldEmployeeNavItems();
}

export function identitySubtitleForRole(role: TenantRole): string {
  return teamRoleLabel(role);
}
