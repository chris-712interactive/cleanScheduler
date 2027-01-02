import { beforeEach, describe, expect, it, vi } from 'vitest';

const findAuthUserByEmail = vi.fn();
const isOutboundSuppressed = vi.fn(() => true);

vi.mock('@/lib/tenant/findAuthUserByEmail', () => ({
  findAuthUserByEmail: (...args: unknown[]) => findAuthUserByEmail(...args),
}));

vi.mock('@/lib/outbound/suppression', () => ({
  isOutboundSuppressed: () => isOutboundSuppressed(),
}));

vi.mock('@/lib/email/resend', () => ({
  isResendConfigured: () => false,
  sendTransactionalEmail: vi.fn(),
}));

vi.mock('@/lib/portal/publicOrigin', () => ({
  getPublicOrigin: (subdomain: string | null) =>
    subdomain ? `http://${subdomain}.lvh.me:3000` : 'http://lvh.me:3000',
}));

type UserState = {
  id: string;
  email: string;
  app_metadata: Record<string, unknown>;
  last_sign_in_at: string | null;
  banned: boolean;
  password: string | null;
};

function createFakeAdmin(initial?: UserState) {
  const users = new Map<string, UserState>();
  if (initial) users.set(initial.id, initial);
  const invites: Array<Record<string, unknown>> = [];
  const profiles: Array<Record<string, unknown>> = [];

  const admin = {
    users,
    invites,
    profiles,
    auth: {
      admin: {
        createUser: vi.fn(
          async (input: { email: string; app_metadata?: Record<string, unknown> }) => {
            const user: UserState = {
              id: 'user-new',
              email: input.email,
              app_metadata: input.app_metadata ?? {},
              last_sign_in_at: null,
              banned: true,
              password: 'random',
            };
            users.set(user.id, user);
            return { data: { user }, error: null };
          },
        ),
        updateUserById: vi.fn(async (id: string, attrs: Record<string, unknown>) => {
          const user = users.get(id);
          if (!user) return { data: { user: null }, error: { message: 'missing' } };
          if (attrs.app_metadata && typeof attrs.app_metadata === 'object') {
            user.app_metadata = attrs.app_metadata as Record<string, unknown>;
          }
          if (typeof attrs.password === 'string') user.password = attrs.password;
          if (attrs.ban_duration === 'none') user.banned = false;
          if (typeof attrs.ban_duration === 'string' && attrs.ban_duration !== 'none') {
            user.banned = true;
          }
          return { data: { user }, error: null };
        }),
        getUserById: vi.fn(async (id: string) => ({
          data: { user: users.get(id) ?? null },
          error: null,
        })),
        deleteUser: vi.fn(async (id: string) => {
          users.delete(id);
          return { data: { user: null }, error: null };
        }),
      },
    },
    from(table: string) {
      if (table === 'user_profiles') {
        return {
          upsert: async (row: Record<string, unknown>) => {
            profiles.push(row);
            return { error: null };
          },
        };
      }
      return {
        select: () => ({
          eq: () => ({
            is: () => ({
              is: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
            maybeSingle: async () => ({
              data: invites[0] ?? null,
              error: null,
            }),
          }),
        }),
        insert: async (row: Record<string, unknown>) => {
          invites.push({ id: 'invite-1', accepted_at: null, revoked_at: null, ...row });
          return { error: null };
        },
        update: (patch: Record<string, unknown>) => ({
          eq: () => ({
            is: () => ({
              is: () => ({
                select: () => ({
                  maybeSingle: async () => {
                    const current = invites[0];
                    if (!current) return { data: null, error: null };
                    Object.assign(current, patch);
                    return { data: { id: current.id }, error: null };
                  },
                }),
              }),
            }),
          }),
        }),
      };
    },
  };

  return admin;
}

describe('platform sales invite lifecycle', () => {
  beforeEach(() => {
    findAuthUserByEmail.mockReset();
    isOutboundSuppressed.mockReturnValue(true);
  });

  it('refuses any existing Auth email, including a user with no role', async () => {
    findAuthUserByEmail.mockResolvedValue({
      user: { id: 'existing', email: 'taken@example.test', app_metadata: {} },
      error: null,
    });
    const { issuePlatformSalesInvite } = await import('@/lib/admin/platformSalesInvites');
    const result = await issuePlatformSalesInvite({
      admin: createFakeAdmin() as never,
      email: 'taken@example.test',
      displayName: 'Taken',
      invitedByUserId: 'admin-1',
    });
    expect(result).toEqual({ ok: false, error: 'That email already has an account.' });
  });

  it('creates a banned user with no staff role and does not grant sales until accept', async () => {
    findAuthUserByEmail.mockResolvedValue({ user: null, error: null });
    const admin = createFakeAdmin();
    const { issuePlatformSalesInvite, hashPlatformSalesInviteToken } =
      await import('@/lib/admin/platformSalesInvites');
    const issued = await issuePlatformSalesInvite({
      admin: admin as never,
      email: 'closer@example.test',
      displayName: 'Closer',
      invitedByUserId: 'admin-1',
    });
    expect(issued.ok).toBe(true);
    const created = admin.users.get('user-new');
    expect(created?.app_metadata.app_role).toBeUndefined();
    expect(created?.banned).toBe(true);
    expect(admin.profiles[0]?.app_role).toBe('customer');

    created!.password = 'recovered-password';
    created!.last_sign_in_at = new Date().toISOString();
    created!.banned = false;
    expect(created?.app_metadata.app_role).not.toBe('sales');

    const token = issued.ok && issued.inviteUrl ? (issued.inviteUrl.split('#token=')[1] ?? '') : '';
    expect(admin.invites[0]?.token_hash).toBe(
      hashPlatformSalesInviteToken(decodeURIComponent(token)),
    );
  });

  it('returns the fragment link when Resend is not configured', async () => {
    isOutboundSuppressed.mockReturnValue(false);
    findAuthUserByEmail.mockResolvedValue({ user: null, error: null });
    const admin = createFakeAdmin();
    const { issuePlatformSalesInvite } = await import('@/lib/admin/platformSalesInvites');
    const issued = await issuePlatformSalesInvite({
      admin: admin as never,
      email: 'closer@example.test',
      displayName: 'Closer',
      invitedByUserId: 'admin-1',
    });
    expect(issued.ok).toBe(true);
    expect(issued.ok && issued.emailSent).toBe(false);
    expect(issued.ok && issued.inviteUrl).toContain('/complete-sales-invite#token=');
    isOutboundSuppressed.mockReturnValue(true);
  });

  it('grants sales only after a valid accept token and deletes a signed-in invite on revoke', async () => {
    findAuthUserByEmail.mockResolvedValue({ user: null, error: null });
    const admin = createFakeAdmin();
    const invitesApi = await import('@/lib/admin/platformSalesInvites');
    const issued = await invitesApi.issuePlatformSalesInvite({
      admin: admin as never,
      email: 'closer@example.test',
      displayName: 'Closer',
      invitedByUserId: 'admin-1',
    });
    const token =
      issued.ok && issued.inviteUrl
        ? decodeURIComponent(issued.inviteUrl.split('#token=')[1] ?? '')
        : '';

    const accepted = await invitesApi.acceptPlatformSalesInvite({
      admin: admin as never,
      token,
      password: 'long-enough-password',
    });
    expect(accepted.ok).toBe(true);
    expect(admin.users.get('user-new')?.app_metadata.app_role).toBe('sales');
    expect(admin.users.get('user-new')?.banned).toBe(false);

    const admin2 = createFakeAdmin();
    findAuthUserByEmail.mockResolvedValue({ user: null, error: null });
    await invitesApi.issuePlatformSalesInvite({
      admin: admin2 as never,
      email: 'other@example.test',
      displayName: 'Other',
      invitedByUserId: 'admin-1',
    });
    const pendingUser = admin2.users.get('user-new');
    pendingUser!.last_sign_in_at = new Date().toISOString();
    const revoked = await invitesApi.revokePlatformSalesInvite({
      admin: admin2 as never,
      inviteId: 'invite-1',
    });
    expect(revoked.ok).toBe(true);
    expect(admin2.users.has('user-new')).toBe(false);
  });
});
