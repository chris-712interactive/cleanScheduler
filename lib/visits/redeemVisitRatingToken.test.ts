import { beforeEach, describe, expect, it, vi } from 'vitest';

const save = vi.hoisted(() => vi.fn());

vi.mock('@/lib/env', () => ({
  serverEnv: { SUPABASE_SERVICE_ROLE_KEY: 'test-rating-secret' },
}));

vi.mock('@/lib/visits/saveVisitRating', () => ({
  saveVisitRating: save,
}));

import { createVisitRatingToken } from '@/lib/visits/visitRatingToken';
import { redeemVisitRatingToken } from '@/lib/visits/redeemVisitRatingToken';

const issued = createVisitRatingToken('test-rating-secret');

function tokenAdmin(state: { usedAt: string | null; expiresAt?: string }) {
  const row = {
    id: 'token-1',
    tenant_id: 'tenant-1',
    visit_id: 'visit-1',
    customer_id: 'customer-1',
    token_hash: issued.tokenHash,
    expires_at: state.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  };
  return {
    from(table: string) {
      if (table !== 'tenant_visit_rating_tokens') throw new Error(`unexpected table ${table}`);
      const filters: Record<string, unknown> = {};
      let patch: { used_at: string | null } | null = null;
      const api = {
        select() {
          return api;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return api;
        },
        is(column: string, value: unknown) {
          filters[column] = value;
          return api;
        },
        update(next: { used_at: string | null }) {
          patch = next;
          return api;
        },
        maybeSingle() {
          if (filters.token_hash !== row.token_hash) {
            return Promise.resolve({ data: null, error: null });
          }
          return Promise.resolve({ data: { ...row, used_at: state.usedAt }, error: null });
        },
        then(
          resolve: (value: { data: { id: string }[] | null; error: null }) => void,
          reject?: (reason: unknown) => void,
        ) {
          void reject;
          if (!patch) {
            resolve({ data: null, error: null });
            return;
          }
          if (filters.used_at === null) {
            if (state.usedAt == null) {
              state.usedAt = patch.used_at;
              resolve({ data: [{ id: row.id }], error: null });
              return;
            }
            resolve({ data: [], error: null });
            return;
          }
          if (patch.used_at === null && filters.used_at === state.usedAt) {
            state.usedAt = null;
            resolve({ data: null, error: null });
            return;
          }
          resolve({ data: [], error: null });
        },
      };
      return api;
    },
  };
}

describe('redeemVisitRatingToken', () => {
  beforeEach(() => {
    save.mockReset();
    save.mockResolvedValue({
      ok: true,
      ratingId: 'rating-1',
      createdAt: '2026-06-15T12:00:00.000Z',
      rating: 4,
    });
  });

  it('claims the token once when two submits race, and saves with the token tenant', async () => {
    const state = { usedAt: null as string | null };
    const admin = tokenAdmin(state);
    const [first, second] = await Promise.all([
      redeemVisitRatingToken(admin as never, { token: issued.token, stars: 4 }),
      redeemVisitRatingToken(admin as never, { token: issued.token, stars: 1 }),
    ]);
    const results = [first, second];
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok && result.reason === 'reused')).toHaveLength(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[1]).toMatchObject({
      tenantId: 'tenant-1',
      visitId: 'visit-1',
      customerId: 'customer-1',
    });
    expect(state.usedAt).not.toBeNull();
  });

  it('releases the claim when the stars are rejected so the link can be used', async () => {
    const state = { usedAt: null as string | null };
    const admin = tokenAdmin(state);
    save.mockResolvedValueOnce({ ok: false, reason: 'invalid_stars' });
    await expect(
      redeemVisitRatingToken(admin as never, { token: issued.token, stars: '4.9' }),
    ).resolves.toEqual({ ok: false, reason: 'invalid_stars' });
    expect(state.usedAt).toBeNull();
    await expect(
      redeemVisitRatingToken(admin as never, { token: issued.token, stars: 5 }),
    ).resolves.toMatchObject({ ok: true });
  });

  it('keeps the claim when the edit window is already closed', async () => {
    const state = { usedAt: null as string | null };
    const admin = tokenAdmin(state);
    save.mockResolvedValueOnce({ ok: false, reason: 'window_closed' });
    await expect(
      redeemVisitRatingToken(admin as never, { token: issued.token, stars: 2 }),
    ).resolves.toEqual({ ok: false, reason: 'window_closed' });
    expect(state.usedAt).not.toBeNull();
    save.mockClear();
    await expect(
      redeemVisitRatingToken(admin as never, { token: issued.token, stars: 2 }),
    ).resolves.toEqual({ ok: false, reason: 'reused' });
    expect(save).not.toHaveBeenCalled();
  });

  it('rejects a tampered token and an expired token without saving', async () => {
    const state = { usedAt: null as string | null };
    const admin = tokenAdmin(state);
    const tampered = `${issued.token.slice(0, -1)}${issued.token.endsWith('a') ? 'b' : 'a'}`;
    await expect(
      redeemVisitRatingToken(admin as never, { token: tampered, stars: 4 }),
    ).resolves.toEqual({ ok: false, reason: 'tampered' });
    const expired = tokenAdmin({
      usedAt: null,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    await expect(
      redeemVisitRatingToken(expired as never, { token: issued.token, stars: 4 }),
    ).resolves.toEqual({ ok: false, reason: 'expired' });
    expect(save).not.toHaveBeenCalled();
  });
});
