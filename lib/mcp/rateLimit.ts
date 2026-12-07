import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { trustedClientIp } from '@/lib/booking/bookingGuards';

type Db = SupabaseClient<Database>;

/**
 * Registration and the other public connector limits use the platform client
 * IP. `x-vercel-forwarded-for` and `x-real-ip` are set by the edge.
 * `x-forwarded-for` is caller-supplied and must not open a new bucket.
 */
export function clientAddress(request: Request): string {
  return trustedClientIp(request.headers);
}

/** Fail closed. A missing rate-limit function does not leave the endpoint open. */
export async function consumeRateLimit(
  admin: Db,
  input: { scope: string; key: string; limit: number; windowSeconds: number },
): Promise<'ok' | 'limited' | 'unavailable'> {
  const { data, error } = await admin.rpc('consume_public_rate_limit', {
    p_scope: input.scope,
    p_client_key: input.key.slice(0, 128),
    p_limit: input.limit,
    p_window_seconds: input.windowSeconds,
  });
  if (error) return 'unavailable';
  const hits = typeof data === 'number' ? data : Number(data);
  if (!Number.isFinite(hits)) return 'unavailable';
  return hits > input.limit ? 'limited' : 'ok';
}
