import { describe, expect, it } from 'vitest';
import {
  customersMatchingPhone,
  identityIdsMatchingPhoneQuery,
  PHONE_LOOKUP_PAGE_SIZE,
} from '@/lib/security/phoneLookup';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

type Row = {
  id: string;
  tenant_id: string;
  customer_identity_id: string;
  customer_identities: { phone: string | null };
};

function fakeAdmin(rows: Row[]): SupabaseClient<Database> {
  return {
    from(table: string) {
      expect(table).toBe('customers');
      const state = { from: 0, to: PHONE_LOOKUP_PAGE_SIZE - 1, tenantId: '' };
      const api = {
        select() {
          return api;
        },
        eq(column: string, value: string) {
          if (column === 'tenant_id') state.tenantId = value;
          return api;
        },
        order() {
          return api;
        },
        range(from: number, to: number) {
          state.from = from;
          state.to = to;
          return api;
        },
        then(resolve: (value: unknown) => unknown) {
          const matched = rows
            .filter((row) => row.tenant_id === state.tenantId)
            .sort((left, right) => left.id.localeCompare(right.id));
          const page = matched.slice(state.from, state.to + 1);
          return Promise.resolve(resolve({ data: page, error: null }));
        },
      };
      return api;
    },
  } as unknown as SupabaseClient<Database>;
}

function customer(index: number, phone: string): Row {
  const id = `cust-${String(index).padStart(4, '0')}`;
  return {
    id,
    tenant_id: 'tenant-a',
    customer_identity_id: `ident-${String(index).padStart(4, '0')}`,
    customer_identities: { phone },
  };
}

describe('phone lookup paging', () => {
  it('matches a phone on a customer past the first 1000 rows', async () => {
    const rows = Array.from({ length: PHONE_LOOKUP_PAGE_SIZE + 1 }, (_, index) =>
      customer(index, index === PHONE_LOOKUP_PAGE_SIZE ? '+15555550999' : '+15555550100'),
    );
    const admin = fakeAdmin(rows);

    const matches = await customersMatchingPhone(admin, 'tenant-a', '+15555550999');
    expect(matches).toEqual([{ id: 'cust-1000', tenant_id: 'tenant-a', phone: '+15555550999' }]);

    const identityIds = await identityIdsMatchingPhoneQuery(admin, 'tenant-a', '5555550999');
    expect(identityIds).toEqual(['ident-1000']);
  });
});
