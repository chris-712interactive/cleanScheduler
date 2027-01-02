import { isPlatformStaffRole } from '@/lib/auth/platformRoles';
import type { AppRole } from '@/lib/auth/types';

export type PlatformStaffMfaMode = 'page' | 'action';

export type PlatformStaffMfaDecision =
  { kind: 'allow' } | { kind: 'enroll' } | { kind: 'challenge'; nextPath: string };

function pathWithoutQuery(path: string | null | undefined): string {
  const raw = (path ?? '').trim();
  if (!raw) return '/';
  const base = raw.split('?')[0]?.trim() || '/';
  return base.startsWith('/') ? base : `/${base}`;
}

/** Enrollment, challenge, invite accept, and sign-in stay reachable without AAL2. */
export function isPlatformStaffMfaEscapePath(path: string | null | undefined): boolean {
  const base = pathWithoutQuery(path);
  return (
    base === '/settings' ||
    base === '/admin/settings' ||
    base === '/sign-in' ||
    base === '/sign-in/mfa' ||
    base.startsWith('/sign-in/mfa/') ||
    base === '/complete-sales-invite' ||
    base.startsWith('/complete-sales-invite/')
  );
}

export function platformStaffMfaChallengePath(nextPath: string): string {
  const safe = pathWithoutQuery(nextPath);
  return `/sign-in/mfa?next=${encodeURIComponent(safe)}`;
}

export const PLATFORM_STAFF_MFA_ENROLL_PATH = '/settings?mfa=required';

/**
 * Platform staff MFA: super_admin, admin, and sales must enroll TOTP and
 * complete AAL2. Unenrolled page loads may stay on /settings so enrollment
 * and sign-out still work. Enrolled AAL1 users are challenged even on
 * /settings. Server actions and API routes always require AAL2.
 */
export function decidePlatformStaffMfa(input: {
  appRole: AppRole | null | undefined;
  enrolled: boolean;
  verifiedThisSession: boolean;
  path: string;
  mode: PlatformStaffMfaMode;
}): PlatformStaffMfaDecision {
  if (!isPlatformStaffRole(input.appRole)) {
    return { kind: 'allow' };
  }
  if (input.enrolled && input.verifiedThisSession) {
    return { kind: 'allow' };
  }

  const path = pathWithoutQuery(input.path);
  if (
    path === '/sign-in' ||
    path === '/sign-in/mfa' ||
    path.startsWith('/sign-in/mfa/') ||
    path === '/complete-sales-invite' ||
    path.startsWith('/complete-sales-invite/')
  ) {
    return { kind: 'allow' };
  }

  if (!input.enrolled) {
    if (input.mode === 'page' && (path === '/settings' || path === '/admin/settings')) {
      return { kind: 'allow' };
    }
    return { kind: 'enroll' };
  }

  return { kind: 'challenge', nextPath: path };
}
