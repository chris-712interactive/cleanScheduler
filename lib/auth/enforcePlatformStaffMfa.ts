import { redirect } from 'next/navigation';
import { getMfaStatus } from '@/lib/auth/mfa';
import {
  decidePlatformStaffMfa,
  PLATFORM_STAFF_MFA_ENROLL_PATH,
  platformStaffMfaChallengePath,
  type PlatformStaffMfaMode,
} from '@/lib/auth/platformStaffMfa';
import type { AppRole } from '@/lib/auth/types';

/** Redirects platform staff who still need to enroll or complete AAL2. */
export async function enforcePlatformStaffMfa(input: {
  appRole: AppRole | null | undefined;
  path: string;
  mode: PlatformStaffMfaMode;
}): Promise<void> {
  const status = await getMfaStatus();
  const decision = decidePlatformStaffMfa({
    appRole: input.appRole,
    enrolled: status.enrolled,
    verifiedThisSession: status.verifiedThisSession,
    path: input.path,
    mode: input.mode,
  });

  if (decision.kind === 'allow') return;
  if (decision.kind === 'enroll') {
    redirect(PLATFORM_STAFF_MFA_ENROLL_PATH);
  }
  redirect(platformStaffMfaChallengePath(decision.nextPath));
}

/** JSON APIs return 403 instead of an HTML redirect. */
export async function platformStaffMfaApiBlock(
  appRole: AppRole | null | undefined,
): Promise<{ error: string } | null> {
  const status = await getMfaStatus();
  const decision = decidePlatformStaffMfa({
    appRole,
    enrolled: status.enrolled,
    verifiedThisSession: status.verifiedThisSession,
    path: '/api',
    mode: 'action',
  });
  if (decision.kind === 'allow') return null;
  if (decision.kind === 'enroll') {
    return { error: 'Two-factor authentication is required for admin access.' };
  }
  return { error: 'Verify two-factor authentication to continue.' };
}
