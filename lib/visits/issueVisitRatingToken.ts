import type { SupabaseClient } from '@supabase/supabase-js';
import { visitRatingStarLinks, type VisitRatingStarLink } from '@/lib/email/visitRatingEmailCopy';
import { serverEnv } from '@/lib/env';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { createVisitRatingToken, VISIT_RATING_TOKEN_TTL_MS } from '@/lib/visits/visitRatingToken';

type Admin = SupabaseClient<Database>;

export type VisitRatingSettings = {
  enabled: boolean;
  threshold: number;
  available: boolean;
};

function ratingSecret(): string | null {
  try {
    const key = serverEnv.SUPABASE_SERVICE_ROLE_KEY?.trim();
    return key || null;
  } catch {
    return null;
  }
}

export async function loadVisitRatingSettings(
  admin: Admin,
  tenantId: string,
): Promise<VisitRatingSettings> {
  const { data, error } = await admin
    .from('tenant_operational_settings')
    .select('client_ratings_enabled, client_rating_low_score_threshold')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (
    error &&
    (isMissingColumnError(error, 'client_ratings_enabled') ||
      isMissingColumnError(error, 'client_rating_low_score_threshold'))
  ) {
    return { enabled: false, threshold: 3, available: false };
  }
  if (error || !data) return { enabled: true, threshold: 3, available: !error };
  const raw = data.client_rating_low_score_threshold;
  const threshold = raw >= 1 && raw <= 5 ? raw : 3;
  return {
    enabled: data.client_ratings_enabled !== false,
    threshold,
    available: true,
  };
}

export async function issueVisitRatingToken(
  admin: Admin,
  params: { tenantId: string; visitId: string; customerId: string; now?: Date },
): Promise<{ token: string } | null> {
  const secret = ratingSecret();
  if (!secret) return null;
  const now = params.now ?? new Date();
  const issued = createVisitRatingToken(secret);
  const { error } = await admin.from('tenant_visit_rating_tokens').insert({
    tenant_id: params.tenantId,
    visit_id: params.visitId,
    customer_id: params.customerId,
    token_hash: issued.tokenHash,
    expires_at: new Date(now.getTime() + VISIT_RATING_TOKEN_TTL_MS).toISOString(),
  });
  if (error) return null;
  return { token: issued.token };
}

/** Star links for a customer email. A suppressed send does not mint a token. */
export async function visitRatingLinksForEmail(
  admin: Admin,
  params: { tenantId: string; visitId: string; customerId: string; visitPurpose: string | null },
): Promise<VisitRatingStarLink[] | null> {
  if (params.visitPurpose === 'consultation') return null;
  if (isOutboundSuppressed()) return null;
  const settings = await loadVisitRatingSettings(admin, params.tenantId);
  if (!settings.available || !settings.enabled) return null;
  const issued = await issueVisitRatingToken(admin, params);
  if (!issued) return null;
  return visitRatingStarLinks(issued.token);
}
