import { beforeEach, describe, expect, it, vi } from 'vitest';

const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
const getMfaStatus = vi.fn();

vi.mock('next/navigation', () => ({
  redirect: (url: string) => redirect(url),
}));

vi.mock('@/lib/auth/mfa', () => ({
  getMfaStatus: () => getMfaStatus(),
}));

describe('enforcePlatformStaffMfa', () => {
  beforeEach(() => {
    redirect.mockClear();
    getMfaStatus.mockReset();
  });

  it('redirects an unenrolled admin away from the dashboard', async () => {
    getMfaStatus.mockResolvedValue({
      enrolled: false,
      verifiedThisSession: false,
      factorId: null,
    });
    const { enforcePlatformStaffMfa } = await import('@/lib/auth/enforcePlatformStaffMfa');
    await expect(
      enforcePlatformStaffMfa({ appRole: 'admin', path: '/', mode: 'page' }),
    ).rejects.toThrow('REDIRECT:/settings?mfa=required');
  });

  it('lets an unenrolled sales user stay on settings', async () => {
    getMfaStatus.mockResolvedValue({
      enrolled: false,
      verifiedThisSession: false,
      factorId: null,
    });
    const { enforcePlatformStaffMfa } = await import('@/lib/auth/enforcePlatformStaffMfa');
    await expect(
      enforcePlatformStaffMfa({ appRole: 'sales', path: '/settings', mode: 'page' }),
    ).resolves.toBeUndefined();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('challenges a super_admin who enrolled but is not AAL2', async () => {
    getMfaStatus.mockResolvedValue({
      enrolled: true,
      verifiedThisSession: false,
      factorId: 'factor-1',
    });
    const { enforcePlatformStaffMfa } = await import('@/lib/auth/enforcePlatformStaffMfa');
    await expect(
      enforcePlatformStaffMfa({ appRole: 'super_admin', path: '/fraud', mode: 'page' }),
    ).rejects.toThrow('REDIRECT:/sign-in/mfa?next=%2Ffraud');
  });

  it('challenges an enrolled admin on settings until AAL2', async () => {
    getMfaStatus.mockResolvedValue({
      enrolled: true,
      verifiedThisSession: false,
      factorId: 'factor-1',
    });
    const { enforcePlatformStaffMfa } = await import('@/lib/auth/enforcePlatformStaffMfa');
    await expect(
      enforcePlatformStaffMfa({ appRole: 'admin', path: '/settings', mode: 'page' }),
    ).rejects.toThrow('REDIRECT:/sign-in/mfa?next=%2Fsettings');
  });

  it('does not challenge after the handoff marker counts as AAL2', async () => {
    getMfaStatus.mockResolvedValue({
      enrolled: true,
      verifiedThisSession: true,
      factorId: 'factor-1',
    });
    const { enforcePlatformStaffMfa } = await import('@/lib/auth/enforcePlatformStaffMfa');
    await expect(
      enforcePlatformStaffMfa({ appRole: 'admin', path: '/', mode: 'page' }),
    ).resolves.toBeUndefined();
  });
});
