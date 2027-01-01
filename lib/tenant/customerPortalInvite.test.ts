import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  invite: null as {
    token: string;
    email_normalized: string;
    used_at: string | null;
    expires_at: string;
  } | null,
  inserted: 0,
  sent: vi.fn(),
}));

vi.mock('@/lib/billing/tenantFeatureGate', () => ({
  assertTenantFeatureEnabled: async () => {},
  featureGateErrorMessage: () => null,
}));
vi.mock('@/lib/email/resend', () => ({
  isResendConfigured: () => true,
  sendCustomerPortalInviteEmail: (input: unknown) => harness.sent(input),
}));
vi.mock('@/lib/email/emailBrand', () => ({
  loadTenantEmailBrand: async () => null,
  tenantEmailBrand: () => ({ name: 'Acme' }),
}));
vi.mock('@/lib/portal/customerPortalOrigin', () => ({
  getCustomerPortalOriginForTenant: async () => 'https://my.example.test',
}));

import {
  ensureCustomerPortalInvite,
  inviteEmailWasSentRecently,
  markInviteEmailSent,
  resetInviteEmailGuard,
} from './customerPortalInvite';

function adminClient() {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const chain = {
        select() {
          return chain;
        },
        insert() {
          harness.inserted += 1;
          harness.invite = {
            token: 'fresh-token',
            email_normalized: 'pat@example.test',
            used_at: null,
            expires_at: new Date(Date.now() + 86400000).toISOString(),
          };
          return chain;
        },
        delete() {
          return chain;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return chain;
        },
        is() {
          return chain;
        },
        gt() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        maybeSingle: async () => {
          if (table === 'customers') {
            return {
              data: {
                id: 'cust-a',
                customer_identities: {
                  id: 'ident-a',
                  email: 'pat@example.test',
                  first_name: 'Pat',
                  full_name: 'Pat Lee',
                  auth_user_id: null,
                },
              },
              error: null,
            };
          }
          if (table === 'tenants') {
            return { data: { name: 'Acme' }, error: null };
          }
          if (table === 'customer_portal_invites') {
            const invite = harness.invite;
            if (
              invite &&
              (!filters.email_normalized || filters.email_normalized === invite.email_normalized)
            ) {
              return { data: { token: invite.token }, error: null };
            }
            return { data: null, error: null };
          }
          return { data: null, error: null };
        },
        single: async () => {
          if (table === 'customer_portal_invites') {
            return { data: { token: harness.invite?.token ?? 'fresh-token' }, error: null };
          }
          return { data: null, error: { message: 'missing' } };
        },
      };
      return chain;
    },
  };
}

describe('ensureCustomerPortalInvite', () => {
  beforeEach(() => {
    harness.invite = {
      token: 'existing-token',
      email_normalized: 'pat@example.test',
      used_at: null,
      expires_at: new Date(Date.now() + 86400000).toISOString(),
    };
    harness.inserted = 0;
    harness.sent.mockReset();
    harness.sent.mockResolvedValue({ ok: true });
    resetInviteEmailGuard();
  });

  it('reuses an unused invite and still emails it when sendEmail is true', async () => {
    const first = await ensureCustomerPortalInvite({
      admin: adminClient() as never,
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      sendEmail: false,
    });
    expect(first.ok).toBe(true);
    if (first.ok && !first.alreadyLinked) {
      expect(first.token).toBe('existing-token');
      expect(first.emailed).toBe(false);
    }
    expect(harness.sent).not.toHaveBeenCalled();

    const second = await ensureCustomerPortalInvite({
      admin: adminClient() as never,
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      sendEmail: true,
    });
    expect(second.ok).toBe(true);
    if (second.ok && !second.alreadyLinked) {
      expect(second.token).toBe('existing-token');
      expect(second.emailed).toBe(true);
    }
    expect(harness.sent).toHaveBeenCalledTimes(1);
    expect(harness.inserted).toBe(0);
  });

  it('suppresses a repeat email only after the invite was actually emailed', async () => {
    markInviteEmailSent('existing-token');
    expect(inviteEmailWasSentRecently('existing-token')).toBe(true);
    const result = await ensureCustomerPortalInvite({
      admin: adminClient() as never,
      tenantId: 'tenant-a',
      customerId: 'cust-a',
      sendEmail: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok && !result.alreadyLinked) expect(result.emailed).toBe(true);
    expect(harness.sent).not.toHaveBeenCalled();
  });
});
