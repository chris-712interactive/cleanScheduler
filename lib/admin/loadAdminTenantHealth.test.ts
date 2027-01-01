import { describe, expect, it } from 'vitest';
import { mergeRecentTenantActivity } from '@/lib/admin/loadAdminTenantHealth';

describe('mergeRecentTenantActivity', () => {
  it('keeps the newest 20 audit and support rows', () => {
    const rows = Array.from({ length: 25 }, (_, index) => ({
      id: `row-${index}`,
      source: index % 2 === 0 ? ('audit' as const) : ('support' as const),
      label: `Event ${index}`,
      actorName: 'Ada',
      createdAt: new Date(Date.UTC(2027, 0, 1, 0, index)).toISOString(),
      detail: null,
    }));

    const merged = mergeRecentTenantActivity(rows, 20);
    expect(merged).toHaveLength(20);
    expect(merged[0]?.id).toBe('row-24');
    expect(merged[19]?.id).toBe('row-5');
  });
});
