import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

type Db = SupabaseClient<Database>;

export function clientAddress(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return (forwarded || 'unknown').slice(0, 128);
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
