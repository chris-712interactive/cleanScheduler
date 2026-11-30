import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => {
  const state = {
    kind: 'site',
    slug: 'alpha' as string | null,
    hits: 1,
    tenantId: 'tenant-alpha' as string | null,
    cache: null as null | { bedrooms: number; bathrooms: number; sqft: number },
    remoteCalls: null as number | null,
    upserts: [] as string[],
    eqs: [] as string[],
  };
  function builder(table: string) {
    const api = {
      select() {
        return api;
      },
      eq(column: string, value: unknown) {
        state.eqs.push(`${table}.${column}=${String(value)}`);
        return api;
      },
      maybeSingle: async () => {
        if (table === 'tenants') {
          return { data: state.tenantId ? { id: state.tenantId } : null, error: null };
        }
        if (table === 'tenant_property_record_cache') return { data: state.cache, error: null };
        if (table === 'tenant_property_record_lookup_usage') {
          return {
            data: state.remoteCalls == null ? null : { remote_calls: state.remoteCalls },
            error: null,
          };
        }
        return { data: null, error: null };
      },
      upsert: async () => {
        state.upserts.push(table);
        return { error: null };
      },
    };
    return api;
  }
  return {
    state,
    admin: {
      from: builder,
      rpc: async () => ({ data: state.hits, error: null }),
    },
  };
});

vi.mock('@/lib/env', () => ({
  serverEnv: { RENTCAST_API_KEY: undefined },
}));

vi.mock('@/lib/portal', () => ({
  getPortalContext: async () => ({
    kind: harness.state.kind,
    tenantSlug: harness.state.slug,
    whiteLabelCustomerPortal: false,
    whiteLabelHostname: null,
  }),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-vercel-forwarded-for': '203.0.113.10' }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => harness.admin,
}));

import { GET, POST } from '@/app/book/property-record/route';

const address = {
  tenantSlug: 'alpha',
  addressLine1: '1 Main St',
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
};

describe('property record route', () => {
  beforeEach(() => {
    harness.state.kind = 'site';
    harness.state.slug = 'alpha';
    harness.state.hits = 1;
    harness.state.tenantId = 'tenant-alpha';
    harness.state.cache = null;
    harness.state.remoteCalls = null;
    harness.state.upserts = [];
    harness.state.eqs = [];
  });

  it('rejects GET', async () => {
    const response = GET();
    expect(response.status).toBe(405);
  });

  it('does not look up a tenant when the host is not that tenant site', async () => {
    harness.state.kind = 'marketing';
    harness.state.slug = null;
    const response = await POST(
      new Request('https://alpha.lvh.me/book/property-record', {
        method: 'POST',
        body: JSON.stringify(address),
      }),
    );
    expect(response.status).toBe(404);
    expect(harness.state.eqs).toEqual([]);
  });

  it('rejects a body slug that does not match the host tenant', async () => {
    const response = await POST(
      new Request('https://alpha.lvh.me/book/property-record', {
        method: 'POST',
        body: JSON.stringify({ ...address, tenantSlug: 'beta' }),
      }),
    );
    expect(response.status).toBe(404);
    expect(harness.state.eqs.some((entry) => entry.includes('beta'))).toBe(false);
  });

  it('rejects an incomplete address', async () => {
    const response = await POST(
      new Request('https://alpha.lvh.me/book/property-record', {
        method: 'POST',
        body: JSON.stringify({ tenantSlug: 'alpha', addressLine1: '1 Main St' }),
      }),
    );
    expect(response.status).toBe(400);
  });

  it('returns the cached record for this tenant and does not call RentCast', async () => {
    harness.state.cache = { bedrooms: 3, bathrooms: 2, sqft: 1500 };
    const response = await POST(
      new Request('https://alpha.lvh.me/book/property-record', {
        method: 'POST',
        body: JSON.stringify(address),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ bedrooms: 3, bathrooms: 2, sqft: 1500 });
    expect(harness.state.eqs).toContain('tenant_property_record_cache.tenant_id=tenant-alpha');
    expect(harness.state.upserts).toEqual([]);
  });

  it('returns an empty prefill when the monthly RentCast cap is already used', async () => {
    harness.state.remoteCalls = 50;
    const response = await POST(
      new Request('https://alpha.lvh.me/book/property-record', {
        method: 'POST',
        body: JSON.stringify(address),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ bedrooms: null, bathrooms: null, sqft: null });
    expect(harness.state.upserts).toEqual([]);
  });
});
