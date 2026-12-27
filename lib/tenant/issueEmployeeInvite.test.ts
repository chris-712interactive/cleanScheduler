import { afterEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => ({
  result: {
    ok: false,
    suppressed: true,
    error: 'Outbound providers are suppressed on this environment',
  } as { ok: true } | { ok: false; error: string; suppressed?: true },
}));

vi.mock('@/lib/email/resend', () => ({
  isResendConfigured: () => true,
  sendEmployeeInviteEmail: async () => send.result,
}));
vi.mock('@/lib/email/emailBrand', () => ({
  emailBrandForTenant: async () => ({ name: 'Acme' }),
}));
vi.mock('@/lib/portal/publicOrigin', () => ({
  getPublicOrigin: (slug: string | null) =>
    slug ? `http://${slug}.lvh.me:3000` : 'http://lvh.me:3000',
}));
vi.mock('@/lib/billing/teamSeats', () => ({
  countTeamSeatUsage: async () => ({}),
  assertCanAssignTeamSeat: () => {},
  teamSeatGateErrorMessage: () => null,
}));
vi.mock('@/lib/billing/tenantFeatureGate', () => ({
  assertFeatureEnabledForPlan: () => {},
  featureGateErrorMessage: () => null,
}));
vi.mock('@/lib/billing/checkLimit', () => ({
  isLimitExceededError: () => false,
}));

import { issueEmployeeInvite } from '@/lib/tenant/issueEmployeeInvite';

function adminMock() {
  const deleted: string[] = [];
  const inserted: Record<string, unknown>[] = [];
  const admin = {
    deleted,
    inserted,
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: [] }, error: null }),
      },
    },
    from(table: string) {
      const api = {
        select() {
          return api;
        },
        insert(row: Record<string, unknown>) {
          inserted.push(row);
          return api;
        },
        delete() {
          return api;
        },
        eq(column: string, value: unknown) {
          if (table === 'employee_invites' && column === 'token') deleted.push(String(value));
          return api;
        },
        is() {
          return api;
        },
        neq() {
          return api;
        },
        limit() {
          return api;
        },
        maybeSingle: async () => {
          if (table === 'tenants') {
            return { data: { name: 'Acme', slug: 'acme' }, error: null };
          }
          if (table === 'tenant_roles') {
            return {
              data: {
                id: 'custom-1',
                name: 'Office lead',
                slug: 'office-lead',
                base_role: 'viewer',
                is_system: false,
                tenant_id: 'tenant-1',
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
        single: async () => ({ data: { token: 'invite-token' }, error: null }),
      };
      return api;
    },
  };
  return admin;
}

describe('issueEmployeeInvite', () => {
  afterEach(() => {
    send.result = {
      ok: false,
      suppressed: true,
      error: 'Outbound providers are suppressed on this environment',
    };
  });

  it('keeps the invite row when outbound email is suppressed', async () => {
    const admin = adminMock();
    const result = await issueEmployeeInvite({
      admin: admin as never,
      tenantId: 'tenant-1',
      email: 'viewer.invite@example.test',
      invitedRole: 'viewer',
      invitedByUserId: 'owner-1',
      actorRole: 'owner',
      plan: 'business',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.emailSuppressed).toBe(true);
      expect(result.inviteUrl).toContain('invite-token');
    }
    expect(admin.deleted).toEqual([]);
    expect(admin.inserted[0]?.email_normalized).toBe('viewer.invite@example.test');
  });

  it('stores a custom role id on the invite', async () => {
    send.result = { ok: true };
    const admin = adminMock();
    const result = await issueEmployeeInvite({
      admin: admin as never,
      tenantId: 'tenant-1',
      email: 'lead.invite@example.test',
      invitedRole: 'viewer',
      invitedByUserId: 'owner-1',
      actorRole: 'owner',
      plan: 'business',
      roleId: 'custom-1',
    });
    expect(result.ok).toBe(true);
    expect(admin.inserted[0]?.role_id).toBe('custom-1');
    expect(admin.inserted[0]?.invited_role).toBe('viewer');
  });
});
