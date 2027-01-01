import { describe, expect, it } from 'vitest';
import { claimVisitCompletion } from '@/lib/visits/claimVisitCompletion';

function mockAdmin(result: { data: { id: string } | null; error: { message: string } | null }) {
  const filters: Record<string, string> = {};
  const chain = {
    update() {
      return chain;
    },
    eq(column: string, value: string) {
      filters[column] = value;
      return chain;
    },
    select() {
      return chain;
    },
    maybeSingle: async () => result,
  };
  return {
    admin: {
      from: () => chain,
    },
    filters,
  };
}

describe('claimVisitCompletion', () => {
  it('claims only a scheduled visit for this tenant', async () => {
    const { admin, filters } = mockAdmin({ data: { id: 'visit-1' }, error: null });
    await expect(
      claimVisitCompletion(admin as never, {
        tenantId: 'tenant-a',
        visitId: 'visit-1',
        completedAt: '2027-01-01T12:00:00.000Z',
        actorUserId: 'user-1',
      }),
    ).resolves.toEqual({ claimed: true, error: null });
    expect(filters).toMatchObject({
      id: 'visit-1',
      tenant_id: 'tenant-a',
      status: 'scheduled',
    });
  });

  it('returns unclaimed when another completion already won', async () => {
    const { admin } = mockAdmin({ data: null, error: null });
    await expect(
      claimVisitCompletion(admin as never, {
        tenantId: 'tenant-a',
        visitId: 'visit-1',
        completedAt: '2027-01-01T12:00:00.000Z',
        actorUserId: 'user-1',
      }),
    ).resolves.toEqual({ claimed: false, error: null });
  });
});
