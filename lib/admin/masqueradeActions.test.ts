import { beforeEach, describe, expect, it, vi } from 'vitest';

const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
const getUserById = vi.fn();
const updateUserById = vi.fn();
const inserts: string[] = [];
let closeError: { message: string } | null = null;
let auditError: { message: string } | null = null;

vi.mock('next/navigation', () => ({
  redirect: (url: string) => redirect(url),
}));

vi.mock('next/headers', () => ({
  headers: async () => ({
    get: (name: string) => (name === 'x-portal' ? 'tenant' : null),
  }),
}));

vi.mock('@/lib/auth/portalAccess', () => ({
  requirePlatformAdmin: async () => ({
    user: { id: 'staff-1' },
    claims: { appRole: 'admin', masqueradeTargetTenantId: 'tenant-1' },
  }),
}));

vi.mock('@/lib/portal/publicOrigin', () => ({
  getPublicOrigin: () => 'http://admin.lvh.me:3000',
}));

const signOut = vi.fn(async () => undefined);

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { signOut },
  }),
  createAdminClient: () => ({
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle: async () => ({
                  data: table === 'tenants' ? { slug: 'acme-clean' } : null,
                  error: null,
                }),
              };
            },
          };
        },
        update() {
          return {
            eq() {
              return {
                is() {
                  return {
                    select: async () => ({
                      error: closeError,
                      data: closeError ? null : [{ id: 'session-1', target_tenant_id: 'tenant-1' }],
                    }),
                  };
                },
              };
            },
          };
        },
        insert(payload: { action?: string }) {
          inserts.push(payload.action ?? table);
          return Promise.resolve({
            error: payload.action === 'masquerade.end' ? auditError : null,
          });
        },
      };
    },
    auth: {
      admin: {
        getUserById,
        updateUserById,
      },
    },
  }),
}));

import { endMasqueradeAction } from '@/lib/admin/masqueradeActions';

describe('endMasqueradeAction', () => {
  beforeEach(() => {
    closeError = null;
    auditError = null;
    inserts.length = 0;
    redirect.mockClear();
    signOut.mockClear();
    getUserById.mockReset();
    updateUserById.mockReset();
    getUserById.mockResolvedValue({
      data: { user: { app_metadata: { app_role: 'admin' } } },
      error: null,
    });
    updateUserById.mockResolvedValue({ error: null });
  });

  it('surfaces a failed session close and does not record the end', async () => {
    closeError = { message: 'db down' };
    const result = await endMasqueradeAction({}, new FormData());
    expect(result).toEqual({ error: 'Support mode could not be closed. Try again.' });
    expect(inserts).not.toContain('masquerade.end');
    expect(updateUserById).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('surfaces a failed end audit or metadata clear after the session is closed', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    auditError = { message: 'audit down' };
    const auditResult = await endMasqueradeAction({}, new FormData());
    expect(auditResult).toEqual({
      error: 'Support mode was closed, but the end record or staff metadata could not be updated.',
    });
    expect(updateUserById).toHaveBeenCalledWith('staff-1', {
      app_metadata: {
        masquerade_target_tenant_id: null,
        current_tenant_id: null,
      },
    });
    expect(redirect).not.toHaveBeenCalled();
    expect(errorLog).toHaveBeenCalled();

    auditError = null;
    updateUserById.mockResolvedValue({ error: { message: 'metadata down' } });
    errorLog.mockClear();
    const metaResult = await endMasqueradeAction({}, new FormData());
    expect(metaResult.error).toMatch(/could not be updated/);
    expect(redirect).not.toHaveBeenCalled();
    expect(errorLog).toHaveBeenCalled();
    errorLog.mockRestore();
  });

  it('signs out the tenant host and returns to the tenant admin page', async () => {
    await expect(endMasqueradeAction({}, new FormData())).rejects.toThrow(
      'REDIRECT:http://admin.lvh.me:3000/tenants/acme-clean',
    );
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});
