import type { SupabaseClient } from '@supabase/supabase-js';
import { serverEnv } from '@/lib/env';
import type { Database } from '@/lib/supabase/database.types';
import { saveVisitRating } from '@/lib/visits/saveVisitRating';
import {
  hashVisitRatingToken,
  validateVisitRatingToken,
  visitRatingTokenSignature,
  type VisitRatingTokenStatus,
} from '@/lib/visits/visitRatingToken';

type Admin = SupabaseClient<Database>;

export type RedeemVisitRatingFailure =
  | VisitRatingTokenStatus
  | 'invalid_stars'
  | 'unavailable'
  | 'disabled'
  | 'not_found'
  | 'not_completed'
  | 'consultation'
  | 'wrong_customer'
  | 'window_closed';

export type RedeemVisitRatingResult =
  | { ok: true; ratingId: string; createdAt: string; rating: number }
  | { ok: false; reason: RedeemVisitRatingFailure };

export async function redeemVisitRatingToken(
  admin: Admin,
  params: { token: string; stars: unknown; comment?: string | null; now?: Date },
): Promise<RedeemVisitRatingResult> {
  const now = params.now ?? new Date();
  let secret = '';
  try {
    secret = serverEnv.SUPABASE_SERVICE_ROLE_KEY;
  } catch {
    return { ok: false, reason: 'unknown' };
  }
  if (visitRatingTokenSignature(params.token, secret) !== 'ok') {
    return { ok: false, reason: 'tampered' };
  }

  const { data: row, error } = await admin
    .from('tenant_visit_rating_tokens')
    .select('id, tenant_id, visit_id, customer_id, token_hash, expires_at, used_at')
    .eq('token_hash', hashVisitRatingToken(params.token))
    .maybeSingle();
  if (error || !row) return { ok: false, reason: 'unknown' };

  const checked = validateVisitRatingToken({
    token: params.token,
    secret,
    record: {
      tokenHash: row.token_hash,
      expiresAt: new Date(row.expires_at),
      usedAt: row.used_at ? new Date(row.used_at) : null,
    },
    now,
  });
  if (checked !== 'ok') return { ok: false, reason: checked };

  const saved = await saveVisitRating(admin, {
    tenantId: row.tenant_id,
    visitId: row.visit_id,
    customerId: row.customer_id,
    stars: params.stars,
    comment: params.comment,
    source: 'email',
    now,
  });
  if (!saved.ok && saved.reason !== 'window_closed') return saved;

  await admin
    .from('tenant_visit_rating_tokens')
    .update({ used_at: now.toISOString() })
    .eq('id', row.id)
    .is('used_at', null);

  if (!saved.ok) return saved;
  return saved;
}
