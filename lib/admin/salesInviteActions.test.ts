import { beforeEach, describe, expect, it, vi } from 'vitest';

const requirePlatformAdmin = vi.fn();
const issuePlatformSalesInvite = vi.fn();
const recordPlatformAuditEvent = vi.fn();

vi.mock('@/lib/auth/portalAccess', () => ({
  requirePlatformAdmin: (...args: unknown[]) => requirePlatformAdmin(...args),
  requirePortalAccess: vi.fn(),
}));

vi.mock('@/lib/admin/platformSalesInvites', () => ({
  issuePlatformSalesInvite: (...args: unknown[]) => issuePlatformSalesInvite(...args),
  revokePlatformSalesInvite: vi.fn(),
  acceptPlatformSalesInvite: vi.fn(),
}));

vi.mock('@/lib/audit/recordPlatformAuditEvent', () => ({
  recordPlatformAuditEvent: (...args: unknown[]) => recordPlatformAuditEvent(...args),
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({}),
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

describe('invitePlatformSalesUserAction', () => {
  beforeEach(() => {
    requirePlatformAdmin.mockReset();
    issuePlatformSalesInvite.mockReset();
    recordPlatformAuditEvent.mockReset();
    requirePlatformAdmin.mockResolvedValue({ user: { id: 'admin-1' } });
  });

  it('keeps name and email when the address is invalid', async () => {
    const { invitePlatformSalesUserAction } = await import('@/lib/admin/salesActions');
    const form = new FormData();
    form.set('displayName', 'Alex');
    form.set('email', 'not-an-email');
    const result = await invitePlatformSalesUserAction({}, form);
    expect(result.error).toMatch(/valid email/i);
    expect(result.displayName).toBe('Alex');
    expect(result.email).toBe('not-an-email');
    expect(issuePlatformSalesInvite).not.toHaveBeenCalled();
  });

  it('returns a copyable link when outbound is suppressed', async () => {
    issuePlatformSalesInvite.mockResolvedValue({
      ok: true,
      email: 'closer@example.test',
      inviteUrl: 'http://admin.lvh.me:3000/complete-sales-invite#token=secret',
      emailSent: false,
    });
    const { invitePlatformSalesUserAction } = await import('@/lib/admin/salesActions');
    const form = new FormData();
    form.set('displayName', 'Alex');
    form.set('email', 'closer@example.test');
    const result = await invitePlatformSalesUserAction({}, form);
    expect(result.inviteUrl).toContain('complete-sales-invite');
    expect(result.success).toMatch(/closer@example.test/);
    expect(recordPlatformAuditEvent).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        payload: { email: 'closer@example.test' },
      }),
    );
    const payload = recordPlatformAuditEvent.mock.calls[0]?.[1]?.payload as Record<string, unknown>;
    expect(JSON.stringify(payload)).not.toContain('secret');
  });

  it('confirms the address when the invite email is sent', async () => {
    issuePlatformSalesInvite.mockResolvedValue({
      ok: true,
      email: 'closer@example.test',
      inviteUrl: null,
      emailSent: true,
    });
    const { invitePlatformSalesUserAction } = await import('@/lib/admin/salesActions');
    const form = new FormData();
    form.set('email', 'closer@example.test');
    const result = await invitePlatformSalesUserAction({}, form);
    expect(result.success).toBe('Invite sent to closer@example.test.');
    expect(result.inviteUrl).toBeUndefined();
  });

  it('keeps the form filled when the email already exists', async () => {
    issuePlatformSalesInvite.mockResolvedValue({
      ok: false,
      error: 'That email already has an account.',
    });
    const { invitePlatformSalesUserAction } = await import('@/lib/admin/salesActions');
    const form = new FormData();
    form.set('displayName', 'Alex');
    form.set('email', 'owner.residential@example.test');
    const result = await invitePlatformSalesUserAction({}, form);
    expect(result.error).toMatch(/already has an account/);
    expect(result.displayName).toBe('Alex');
    expect(result.email).toBe('owner.residential@example.test');
  });

  it('returns the MFA redirect when an AAL1 admin replays the invite action', async () => {
    requirePlatformAdmin.mockRejectedValue(new Error('REDIRECT:/settings?mfa=required'));
    const { invitePlatformSalesUserAction } = await import('@/lib/admin/salesActions');
    const form = new FormData();
    form.set('email', 'closer@example.test');
    await expect(invitePlatformSalesUserAction({}, form)).rejects.toThrow(
      'REDIRECT:/settings?mfa=required',
    );
  });
});
