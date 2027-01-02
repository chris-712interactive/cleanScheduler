import { beforeEach, describe, expect, it, vi } from 'vitest';

const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
const inserted: Array<{ table: string; payload: Record<string, unknown> }> = [];
let grant: { id: string; tenant_id: string; expires_at: string; revoked_at: null } | null = null;

vi.mock('next/navigation', () => ({
  redirect: (url: string) => redirect(url),
}));
vi.mock('next/headers', () => ({
  headers: async () => ({ get: () => null }),
}));
vi.mock('@/lib/auth/portalAccess', () => ({
  requirePlatformAdmin: async () => ({
    user: { id: 'staff-1' },
    claims: { appRole: 'admin', masqueradeTargetTenantId: null },
  }),
}));
vi.mock('@/lib/portal/publicOrigin', () => ({
  getPublicOrigin: (slug: string) => `http://${slug}.lvh.me:3000`,
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from(table: string) {
      if (table === 'tenants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { id: 'tenant-1', slug: 'acme' }, error: null }),
            }),
          }),
        };
      }
      if (table === 'tenant_support_access_grants') {
        return {
          select: () => ({
            eq: () => ({
              is: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: grant, error: null }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'masquerade_sessions') {
        return {
          update: () => ({
            eq: () => ({
              is: async () => ({ error: null }),
            }),
          }),
          insert: (payload: Record<string, unknown>) => {
            inserted.push({ table, payload });
            return {
              select: () => ({
                single: async () => ({ data: { id: 'session-1' }, error: null }),
              }),
            };
          },
        };
      }
      return {
        insert: async (payload: Record<string, unknown>) => {
          inserted.push({ table, payload });
          return { error: null };
        },
      };
    },
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: { id: 'staff-1' } }, error: null }),
        updateUserById: async () => ({ error: null }),
      },
    },
  }),
}));

import { startMasqueradeAction } from '@/lib/admin/masqueradeActions';

describe('startMasqueradeAction consent', () => {
  beforeEach(() => {
    grant = null;
    inserted.length = 0;
    redirect.mockClear();
  });

  it('does not open a session when the workspace has not allowed support', async () => {
    const data = new FormData();
    data.set('tenant_slug', 'acme');
    data.set('tenant_id', 'tenant-1');
    await expect(startMasqueradeAction(data)).rejects.toThrow('error=consent_required');
    expect(inserted.some((row) => row.table === 'masquerade_sessions')).toBe(false);
  });

  it('opens a session only against the live grant', async () => {
    grant = {
      id: 'grant-1',
      tenant_id: 'tenant-1',
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      revoked_at: null,
    };
    const data = new FormData();
    data.set('tenant_slug', 'acme');
    data.set('tenant_id', 'tenant-1');
    await expect(startMasqueradeAction(data)).rejects.toThrow('/auth/masquerade-handoff');
    const session = inserted.find((row) => row.table === 'masquerade_sessions');
    expect(session?.payload.consent_grant_id).toBe('grant-1');
    expect(inserted.some((row) => row.payload.action === 'session.start')).toBe(true);
    expect(inserted.some((row) => row.payload.action === 'masquerade.start')).toBe(true);
  });
});
