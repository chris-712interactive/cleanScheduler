import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PROPERTY_LOOKUP_IP_LIMIT,
  PROPERTY_LOOKUP_IP_WINDOW_SECONDS,
  RENTCAST_MONTHLY_CALL_LIMIT,
} from '@/lib/booking/bookingSafeguards';
import { rateLimitAllows } from '@/lib/booking/bookingGuards';
import { fetchRentcastPropertyRecord, type RentcastFetch } from '@/lib/booking/rentcastClient';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

export type PropertyRecordBody = {
  bedrooms: number | null;
  bathrooms: number | null;
  sqft: number | null;
};

export type PropertyLookupResult = {
  status: number;
  body: PropertyRecordBody;
};

const EMPTY: PropertyRecordBody = { bedrooms: null, bathrooms: null, sqft: null };

export function normalizePropertyAddressKey(input: {
  line1: string;
  city: string;
  state: string;
  postalCode: string;
}): string | null {
  const parts = [input.line1, input.city, input.state, input.postalCode].map((part) =>
    part.trim().toLowerCase().replace(/\s+/g, ' '),
  );
  if (parts.some((part) => part.length === 0)) return null;
  if (parts[0]!.length > 200 || parts.join('|').length > 400) return null;
  return parts.join('|');
}

export function rentcastAddressQuery(input: {
  line1: string;
  city: string;
  state: string;
  postalCode: string;
}): string {
  return `${input.line1.trim()}, ${input.city.trim()}, ${input.state.trim()} ${input.postalCode.trim()}`;
}

export function utcMonthStart(now: Date): string {
  return now.toISOString().slice(0, 7) + '-01';
}

function readSize(row: {
  bedrooms: number | null;
  bathrooms: number | null;
  sqft: number | null;
}): PropertyRecordBody {
  return {
    bedrooms: row.bedrooms,
    bathrooms: row.bathrooms == null ? null : Number(row.bathrooms),
    sqft: row.sqft,
  };
}

function parseBody(body: unknown): {
  tenantSlug: string;
  line1: string;
  city: string;
  state: string;
  postalCode: string;
} | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  const tenantSlug =
    typeof record.tenantSlug === 'string' ? record.tenantSlug.trim().toLowerCase() : '';
  const line1 = typeof record.addressLine1 === 'string' ? record.addressLine1.trim() : '';
  const city = typeof record.city === 'string' ? record.city.trim() : '';
  const state = typeof record.state === 'string' ? record.state.trim() : '';
  const postalCode = typeof record.postalCode === 'string' ? record.postalCode.trim() : '';
  if (!tenantSlug || tenantSlug.length > 80) return null;
  return { tenantSlug, line1, city, state, postalCode };
}

export async function lookupPublicPropertyRecord(input: {
  portalKind: string;
  portalSlug: string | null;
  body: unknown;
  clientKey: string;
  admin: Admin;
  apiKey: string | undefined;
  now?: Date;
  fetchImpl?: RentcastFetch;
}): Promise<PropertyLookupResult> {
  if (input.portalKind !== 'site' || !input.portalSlug) {
    return { status: 404, body: EMPTY };
  }
  const parsed = parseBody(input.body);
  if (!parsed) return { status: 400, body: EMPTY };
  if (parsed.tenantSlug !== input.portalSlug) return { status: 404, body: EMPTY };
  const addressKey = normalizePropertyAddressKey(parsed);
  if (!addressKey) return { status: 400, body: EMPTY };

  const { data: tenant } = await input.admin
    .from('tenants')
    .select('id')
    .eq('slug', input.portalSlug)
    .maybeSingle();
  if (!tenant) return { status: 404, body: EMPTY };

  const { data: hits, error: limitError } = await input.admin.rpc('consume_public_rate_limit', {
    p_scope: 'property_record_lookup',
    p_client_key: `${tenant.id}:${input.clientKey}`.slice(0, 200),
    p_limit: PROPERTY_LOOKUP_IP_LIMIT,
    p_window_seconds: PROPERTY_LOOKUP_IP_WINDOW_SECONDS,
  });
  if (limitError || typeof hits !== 'number' || !rateLimitAllows(hits, PROPERTY_LOOKUP_IP_LIMIT)) {
    return { status: 200, body: EMPTY };
  }

  const { data: cached } = await input.admin
    .from('tenant_property_record_cache')
    .select('bedrooms, bathrooms, sqft')
    .eq('tenant_id', tenant.id)
    .eq('address_key', addressKey)
    .maybeSingle();
  if (cached) return { status: 200, body: readSize(cached) };

  const period = utcMonthStart(input.now ?? new Date());
  const { data: usage } = await input.admin
    .from('tenant_property_record_lookup_usage')
    .select('remote_calls')
    .eq('tenant_id', tenant.id)
    .eq('period_start', period)
    .maybeSingle();
  const used = usage?.remote_calls ?? 0;
  if (!rateLimitAllows(used + 1, RENTCAST_MONTHLY_CALL_LIMIT)) {
    return { status: 200, body: EMPTY };
  }
  if (!input.apiKey?.trim()) return { status: 200, body: EMPTY };

  const record = await fetchRentcastPropertyRecord(
    rentcastAddressQuery(parsed),
    input.apiKey,
    input.fetchImpl,
  );
  const nextCalls = used + 1;
  await input.admin
    .from('tenant_property_record_lookup_usage')
    .upsert(
      { tenant_id: tenant.id, period_start: period, remote_calls: nextCalls },
      { onConflict: 'tenant_id,period_start' },
    );
  if (!record) return { status: 200, body: EMPTY };

  await input.admin.from('tenant_property_record_cache').upsert(
    {
      tenant_id: tenant.id,
      address_key: addressKey,
      display_address: rentcastAddressQuery(parsed).slice(0, 300),
      bedrooms: record.bedrooms,
      bathrooms: record.bathrooms,
      sqft: record.sqft,
      fetched_at: (input.now ?? new Date()).toISOString(),
    },
    { onConflict: 'tenant_id,address_key' },
  );
  return { status: 200, body: record };
}
