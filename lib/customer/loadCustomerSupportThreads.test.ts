import { describe, expect, it } from 'vitest';
import { loadCustomerSupportThreads } from '@/lib/customer/loadCustomerSupportThreads';

const OWN = '00000000-0000-4000-8000-000000000201';
const OTHER = '00000000-0000-4000-8000-000000000202';

function mockAdmin(rows: unknown[], error: { message: string } | null = null) {
  const calls: { column?: string; values?: string[] } = {};
  const admin = {
    from: (table: string) => {
      expect(table).toBe('customer_support_threads');
      return {
        select: () => ({
          in: (column: string, values: string[]) => {
            calls.column = column;
            calls.values = values;
            return {
              order: () => ({
                range: () => Promise.resolve({ data: rows, error }),
              }),
            };
          },
        }),
      };
    },
  };
  return { admin, calls };
}

describe('loadCustomerSupportThreads', () => {
  it('returns an empty list when the login has no linked customers', async () => {
    const { admin } = mockAdmin([]);
    await expect(loadCustomerSupportThreads(admin as never, [])).resolves.toEqual({
      threads: [],
      error: null,
      page: 1,
      pageSize: 20,
      hasMore: false,
    });
  });

  it('queries only the signed-in customer ids', async () => {
    const { admin, calls } = mockAdmin([
      {
        id: 'thread-own',
        subject: 'Gate code',
        status: 'open',
        created_at: '2026-11-16T12:00:00.000Z',
        tenant_id: 'tenant-a',
        customer_id: OWN,
        tenants: { name: 'QA Residential Cleaning' },
      },
    ]);

    const result = await loadCustomerSupportThreads(admin as never, [OWN]);
    expect(calls).toEqual({ column: 'customer_id', values: [OWN] });
    expect(result.error).toBeNull();
    expect(result.threads).toHaveLength(1);
    expect(result.threads[0]?.id).toBe('thread-own');
  });

  it('drops a row whose customer_id is outside the linked set', async () => {
    const { admin } = mockAdmin([
      {
        id: 'thread-own',
        subject: 'Mine',
        status: 'open',
        created_at: '2026-11-16T12:00:00.000Z',
        tenant_id: 'tenant-a',
        customer_id: OWN,
        tenants: { name: 'A' },
      },
      {
        id: 'thread-other',
        subject: 'Theirs',
        status: 'open',
        created_at: '2026-11-16T13:00:00.000Z',
        tenant_id: 'tenant-b',
        customer_id: OTHER,
        tenants: { name: 'B' },
      },
    ]);

    const result = await loadCustomerSupportThreads(admin as never, [OWN]);
    expect(result.threads.map((row) => row.id)).toEqual(['thread-own']);
  });

  it('returns the query error for the caller to log', async () => {
    const { admin } = mockAdmin([], {
      message: 'permission denied for table customer_support_threads',
    });
    const result = await loadCustomerSupportThreads(admin as never, [OWN]);
    expect(result.threads).toEqual([]);
    expect(result.error?.message).toContain('permission denied');
  });
});
