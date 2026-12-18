import { beforeEach, describe, expect, it, vi } from 'vitest';

const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
const rpc = vi.fn();
const getUserById = vi.fn();
const updateUserById = vi.fn();

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => redirect(url),
}));
vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: 'owner',
    roleId: null,
  }),
}));
vi.mock('@/lib/auth/session', () => ({
  getAuthContext: async () => ({ user: { id: 'owner-1' } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    rpc,
    auth: { admin: { getUserById, updateUserById } },
  }),
}));

import {
  grantTenantSupportAccessAction,
  revokeTenantSupportAccessAction,
} from '@/app/tenant/settings/support/supportAccessActions';

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

describe('support access actions', () => {
  beforeEach(() => {
    redirect.mockClear();
    rpc.mockReset();
    getUserById.mockReset();
    updateUserById.mockReset();
    updateUserById.mockResolvedValue({ error: null });
  });

  it('refuses a grant window the database would reject', async () => {
    await expect(
      grantTenantSupportAccessAction(form({ tenant_slug: 'acme', duration_minutes: '90' })),
    ).rejects.toThrow('REDIRECT:/settings/support?error=duration');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('stores a 4 hour grant for the signed-in owner', async () => {
    rpc.mockResolvedValue({ data: 'grant-1', error: null });
    await expect(
      grantTenantSupportAccessAction(form({ tenant_slug: 'acme', duration_minutes: '240' })),
    ).rejects.toThrow('REDIRECT:/settings/support?access=granted');
    expect(rpc).toHaveBeenCalledWith('grant_tenant_support_access', {
      p_tenant: 'tenant-1',
      p_actor: 'owner-1',
      p_minutes: 240,
    });
  });

  it('ends the session and clears staff metadata only for this workspace', async () => {
    rpc.mockResolvedValue({
      data: { ended: [{ session_id: 'session-1', admin_user_id: 'staff-1' }] },
      error: null,
    });
    getUserById.mockResolvedValue({
      data: {
        user: { app_metadata: { masquerade_target_tenant_id: 'tenant-1', app_role: 'admin' } },
      },
      error: null,
    });
    await expect(
      revokeTenantSupportAccessAction({}, form({ tenant_slug: 'acme' })),
    ).rejects.toThrow('REDIRECT:/settings/support?access=revoked');
    expect(updateUserById).toHaveBeenCalledWith('staff-1', {
      app_metadata: { masquerade_target_tenant_id: null, current_tenant_id: null },
    });

    updateUserById.mockClear();
    getUserById.mockResolvedValue({
      data: { user: { app_metadata: { masquerade_target_tenant_id: 'tenant-other' } } },
      error: null,
    });
    await expect(
      revokeTenantSupportAccessAction({}, form({ tenant_slug: 'acme' })),
    ).rejects.toThrow('access=revoked');
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('reports a failed revoke without claiming the session ended', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'db down', code: 'XX000' } });
    const result = await revokeTenantSupportAccessAction({}, form({ tenant_slug: 'acme' }));
    expect(result.error).toMatch(/could not be ended/);
    expect(redirect).not.toHaveBeenCalled();
  });
});
