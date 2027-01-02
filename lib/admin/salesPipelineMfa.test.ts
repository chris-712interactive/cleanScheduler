import { beforeEach, describe, expect, it, vi } from 'vitest';

const requirePortalAccess = vi.fn();

vi.mock('@/lib/auth/portalAccess', () => ({
  requirePortalAccess: (...args: unknown[]) => requirePortalAccess(...args),
  requirePlatformAdmin: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({}),
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

describe('pipeline server actions MFA', () => {
  beforeEach(() => {
    requirePortalAccess.mockReset();
  });

  it('returns the MFA redirect when an AAL1 sales user replays a pipeline action', async () => {
    requirePortalAccess.mockRejectedValue(
      new Error('REDIRECT:/sign-in/mfa?next=%2Fpipeline%2Fnew'),
    );
    const { createSalesLeadAction } = await import('@/lib/admin/salesActions');
    const form = new FormData();
    form.set('businessName', 'Acme');
    await expect(createSalesLeadAction(form)).rejects.toThrow(
      'REDIRECT:/sign-in/mfa?next=%2Fpipeline%2Fnew',
    );
  });
});
