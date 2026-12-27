import { describe, expect, it } from 'vitest';
import { findAuthUserByEmail } from '@/lib/tenant/findAuthUserByEmail';

describe('findAuthUserByEmail', () => {
  it('finds a user past the first 200 accounts', async () => {
    const admin = {
      auth: {
        admin: {
          listUsers: async ({ page }: { page: number }) => {
            if (page === 1) {
              return {
                data: {
                  users: Array.from({ length: 200 }, (_, i) => ({
                    id: `u${i}`,
                    email: `user${i}@example.test`,
                  })),
                },
                error: null,
              };
            }
            return {
              data: { users: [{ id: 'late', email: 'late.user@example.test' }] },
              error: null,
            };
          },
        },
      },
    };

    const found = await findAuthUserByEmail(admin as never, 'late.user@example.test');
    expect(found.user?.id).toBe('late');
  });
});
