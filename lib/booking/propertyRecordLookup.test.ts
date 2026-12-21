import { describe, expect, it, vi } from 'vitest';
import { lookupPublicPropertyRecord } from '@/lib/booking/propertyRecordLookup';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

function adminWithReserve(reserved: number | null) {
  const calls: string[] = [];
  const from = (table: string) => {
    const api = {
      select() {
        return api;
      },
      eq() {
        return api;
      },
      upsert() {
        calls.push(`upsert:${table}`);
        return Promise.resolve({ error: null });
      },
      maybeSingle: async () => {
        if (table === 'tenants') return { data: { id: 'tenant-1' }, error: null };
        return { data: null, error: null };
      },
    };
    return api;
  };
  const admin = {
    from,
    rpc: async (name: string) => {
      calls.push(name);
      if (name === 'reserve_property_record_lookup') return { data: reserved, error: null };
      return { data: 1, error: null };
    },
  } as unknown as SupabaseClient<Database>;
  return { admin, calls };
}

const body = {
  tenantSlug: 'alpha',
  addressLine1: '1 Main St',
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
};

describe('RentCast monthly cap', () => {
  it('does not call RentCast when the atomic reserve is refused', async () => {
    const { admin, calls } = adminWithReserve(null);
    const fetchImpl = vi.fn();
    const result = await lookupPublicPropertyRecord({
      portalKind: 'site',
      portalSlug: 'alpha',
      body,
      clientKey: '203.0.113.10',
      admin,
      apiKey: 'test-key',
      fetchImpl,
    });
    expect(result).toEqual({
      status: 200,
      body: { bedrooms: null, bathrooms: null, sqft: null },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(calls).toContain('reserve_property_record_lookup');
    expect(calls.some((call) => call.startsWith('upsert:'))).toBe(false);
  });

  it('skips the lookup when hybrid instant booking is closed for this caller', async () => {
    const { admin, calls } = adminWithReserve(1);
    const fetchImpl = vi.fn();
    const result = await lookupPublicPropertyRecord({
      portalKind: 'site',
      portalSlug: 'alpha',
      body,
      clientKey: '203.0.113.10',
      admin,
      apiKey: 'test-key',
      fetchImpl,
      instantBookingOpen: false,
    });
    expect(result).toEqual({
      status: 200,
      body: { bedrooms: null, bathrooms: null, sqft: null },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(calls).not.toContain('reserve_property_record_lookup');
  });
});
