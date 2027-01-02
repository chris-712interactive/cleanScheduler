import { describe, expect, it } from 'vitest';
import {
  decidePlatformStaffMfa,
  isPlatformStaffMfaEscapePath,
  platformStaffMfaChallengePath,
} from '@/lib/auth/platformStaffMfa';
import type { AppRole } from '@/lib/auth/types';

const STAFF: AppRole[] = ['super_admin', 'admin', 'sales'];
const OTHER: Array<AppRole | null> = ['employee', 'customer', null];

describe('decidePlatformStaffMfa', () => {
  it.each(OTHER)('does not gate non-staff role %s', (appRole) => {
    expect(
      decidePlatformStaffMfa({
        appRole,
        enrolled: false,
        verifiedThisSession: false,
        path: '/tenants',
        mode: 'page',
      }),
    ).toEqual({ kind: 'allow' });
  });

  it.each(STAFF)('allows %s after enrollment and AAL2', (appRole) => {
    expect(
      decidePlatformStaffMfa({
        appRole,
        enrolled: true,
        verifiedThisSession: true,
        path: '/tenants',
        mode: 'page',
      }),
    ).toEqual({ kind: 'allow' });
    expect(
      decidePlatformStaffMfa({
        appRole,
        enrolled: true,
        verifiedThisSession: true,
        path: '/settings',
        mode: 'action',
      }),
    ).toEqual({ kind: 'allow' });
  });

  it.each(STAFF)('sends unenrolled %s pages to enrollment except settings', (appRole) => {
    expect(
      decidePlatformStaffMfa({
        appRole,
        enrolled: false,
        verifiedThisSession: false,
        path: '/',
        mode: 'page',
      }),
    ).toEqual({ kind: 'enroll' });
    expect(
      decidePlatformStaffMfa({
        appRole,
        enrolled: false,
        verifiedThisSession: false,
        path: '/settings',
        mode: 'page',
      }),
    ).toEqual({ kind: 'allow' });
    expect(
      decidePlatformStaffMfa({
        appRole,
        enrolled: false,
        verifiedThisSession: false,
        path: '/settings',
        mode: 'action',
      }),
    ).toEqual({ kind: 'enroll' });
  });

  it.each(STAFF)(
    'challenges enrolled %s who are not AAL2, including settings actions',
    (appRole) => {
      expect(
        decidePlatformStaffMfa({
          appRole,
          enrolled: true,
          verifiedThisSession: false,
          path: '/pipeline',
          mode: 'page',
        }),
      ).toEqual({ kind: 'challenge', nextPath: '/pipeline' });
      expect(
        decidePlatformStaffMfa({
          appRole,
          enrolled: true,
          verifiedThisSession: false,
          path: '/settings',
          mode: 'page',
        }),
      ).toEqual({ kind: 'challenge', nextPath: '/settings' });
      expect(
        decidePlatformStaffMfa({
          appRole,
          enrolled: true,
          verifiedThisSession: false,
          path: '/settings',
          mode: 'action',
        }),
      ).toEqual({ kind: 'challenge', nextPath: '/settings' });
    },
  );

  it.each(STAFF)('does not loop %s on the MFA challenge or sales invite accept', (appRole) => {
    expect(
      decidePlatformStaffMfa({
        appRole,
        enrolled: true,
        verifiedThisSession: false,
        path: '/sign-in/mfa',
        mode: 'page',
      }),
    ).toEqual({ kind: 'allow' });
    expect(
      decidePlatformStaffMfa({
        appRole,
        enrolled: false,
        verifiedThisSession: false,
        path: '/complete-sales-invite',
        mode: 'page',
      }),
    ).toEqual({ kind: 'allow' });
  });
});

describe('platform staff MFA paths', () => {
  it('treats settings as the enrollment surface', () => {
    expect(isPlatformStaffMfaEscapePath('/settings')).toBe(true);
    expect(isPlatformStaffMfaEscapePath('/admin/settings')).toBe(true);
    expect(isPlatformStaffMfaEscapePath('/tenants')).toBe(false);
  });

  it('puts the original path on the challenge URL', () => {
    expect(platformStaffMfaChallengePath('/fraud')).toBe('/sign-in/mfa?next=%2Ffraud');
  });
});
