import type { HomeSize } from '@/lib/booking/bookingSafeguards';

const RENTCAST_PROPERTIES_URL = 'https://api.rentcast.io/v1/properties';

export type RentcastResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
};

export type RentcastFetch = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal },
) => Promise<RentcastResponse>;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function propertyRecordFromRentcastPayload(payload: unknown): HomeSize | null {
  const row = Array.isArray(payload) ? asRecord(payload[0]) : asRecord(payload);
  if (!row) return null;
  const bedrooms = numberOrNull(row.bedrooms);
  const bathrooms = numberOrNull(row.bathrooms);
  const sqft = numberOrNull(row.squareFootage ?? row.sqft);
  if (bedrooms == null && bathrooms == null && sqft == null) return null;
  return {
    bedrooms: bedrooms == null ? null : Math.max(0, Math.round(bedrooms)),
    bathrooms: bathrooms == null ? null : Math.max(0, bathrooms),
    sqft: sqft == null ? null : Math.max(0, Math.round(sqft)),
  };
}

/**
 * Server-only RentCast lookup. A missing key, HTTP error, timeout, or empty
 * body returns null. The key is sent only as the X-Api-Key header.
 */
export async function fetchRentcastPropertyRecord(
  address: string,
  apiKey: string | undefined,
  fetchImpl: RentcastFetch = fetch,
): Promise<HomeSize | null> {
  const key = apiKey?.trim();
  const query = address.trim();
  if (!key || !query) return null;
  const url = new URL(RENTCAST_PROPERTIES_URL);
  url.searchParams.set('address', query);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetchImpl(url.toString(), {
      headers: { Accept: 'application/json', 'X-Api-Key': key },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return propertyRecordFromRentcastPayload(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
