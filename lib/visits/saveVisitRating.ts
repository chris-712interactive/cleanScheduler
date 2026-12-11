import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { loadVisitRatingSettings } from '@/lib/visits/issueVisitRatingToken';
import { notifyLowVisitRating } from '@/lib/visits/notifyLowVisitRating';
import {
  normalizeVisitRatingComment,
  parseVisitRatingStars,
  visitRatingWritePlan,
} from '@/lib/visits/visitRatingToken';

type Admin = SupabaseClient<Database>;

export type SaveVisitRatingResult =
  | { ok: true; ratingId: string; createdAt: string; rating: number }
  | {
      ok: false;
      reason:
        | 'invalid_stars'
        | 'unavailable'
        | 'disabled'
        | 'not_found'
        | 'not_completed'
        | 'consultation'
        | 'wrong_customer'
        | 'window_closed';
    };

function isMissingRatings(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const text = error.message?.toLowerCase() ?? '';
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (text.includes('tenant_visit_ratings') && text.includes('does not exist')) ||
    isMissingColumnError(error, 'rating')
  );
}

export async function saveVisitRating(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    customerId: string;
    stars: unknown;
    comment?: string | null;
    source: 'email' | 'portal';
    now?: Date;
  },
): Promise<SaveVisitRatingResult> {
  const stars = parseVisitRatingStars(params.stars);
  if (stars == null) return { ok: false, reason: 'invalid_stars' };
  const now = params.now ?? new Date();
  const settings = await loadVisitRatingSettings(admin, params.tenantId);
  if (!settings.available) return { ok: false, reason: 'unavailable' };
  if (!settings.enabled) return { ok: false, reason: 'disabled' };

  const { data: visit, error: visitError } = await admin
    .from('tenant_scheduled_visits')
    .select('id, status, visit_purpose, customer_id, title')
    .eq('id', params.visitId)
    .eq('tenant_id', params.tenantId)
    .maybeSingle();
  if (visitError || !visit) return { ok: false, reason: 'not_found' };
  if (visit.customer_id !== params.customerId) return { ok: false, reason: 'wrong_customer' };
  if (visit.visit_purpose === 'consultation') return { ok: false, reason: 'consultation' };
  if (visit.status !== 'completed') return { ok: false, reason: 'not_completed' };

  const { data: existing, error: existingError } = await admin
    .from('tenant_visit_ratings')
    .select('id, customer_id, created_at, comment')
    .eq('tenant_id', params.tenantId)
    .eq('visit_id', params.visitId)
    .maybeSingle();
  if (existingError) {
    if (isMissingRatings(existingError)) return { ok: false, reason: 'unavailable' };
    console.error('[visitRating] load failed:', existingError.message);
    return { ok: false, reason: 'unavailable' };
  }

  const plan = visitRatingWritePlan({
    existing: existing
      ? { createdAt: new Date(existing.created_at), customerId: existing.customer_id }
      : null,
    customerId: params.customerId,
    now,
  });
  if (plan === 'window_closed') return { ok: false, reason: 'window_closed' };
  if (plan === 'wrong_customer') return { ok: false, reason: 'wrong_customer' };

  const comment =
    params.comment === undefined
      ? (existing?.comment ?? null)
      : normalizeVisitRatingComment(params.comment);

  if (plan === 'create') {
    const inserted = await admin
      .from('tenant_visit_ratings')
      .insert({
        tenant_id: params.tenantId,
        visit_id: params.visitId,
        customer_id: params.customerId,
        rating: stars,
        comment,
        source: params.source,
      })
      .select('id, created_at')
      .single();
    if (inserted.error || !inserted.data) {
      if (inserted.error && isMissingRatings(inserted.error)) {
        return { ok: false, reason: 'unavailable' };
      }
      if (inserted.error?.code === '23505') {
        return updateExistingRating(admin, {
          tenantId: params.tenantId,
          visitId: params.visitId,
          customerId: params.customerId,
          stars,
          comment,
          visitTitle: visit.title,
          threshold: settings.threshold,
          now,
        });
      }
      console.error('[visitRating] insert failed:', inserted.error?.message ?? 'unknown');
      return { ok: false, reason: 'unavailable' };
    }
    await alertLowScore(admin, {
      tenantId: params.tenantId,
      visitId: params.visitId,
      visitTitle: visit.title,
      rating: stars,
      threshold: settings.threshold,
      comment,
    });
    return {
      ok: true,
      ratingId: inserted.data.id,
      createdAt: inserted.data.created_at,
      rating: stars,
    };
  }

  const updated = await admin
    .from('tenant_visit_ratings')
    .update({ rating: stars, comment })
    .eq('id', existing?.id ?? '')
    .eq('tenant_id', params.tenantId)
    .select('id, created_at')
    .single();
  if (updated.error || !updated.data) {
    console.error('[visitRating] update failed:', updated.error?.message ?? 'unknown');
    return { ok: false, reason: 'unavailable' };
  }
  await alertLowScore(admin, {
    tenantId: params.tenantId,
    visitId: params.visitId,
    visitTitle: visit.title,
    rating: stars,
    threshold: settings.threshold,
    comment,
  });
  return {
    ok: true,
    ratingId: updated.data.id,
    createdAt: updated.data.created_at,
    rating: stars,
  };
}

async function updateExistingRating(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    customerId: string;
    stars: number;
    comment: string | null;
    visitTitle: string;
    threshold: number;
    now: Date;
  },
): Promise<SaveVisitRatingResult> {
  const { data: existing } = await admin
    .from('tenant_visit_ratings')
    .select('id, customer_id, created_at')
    .eq('tenant_id', params.tenantId)
    .eq('visit_id', params.visitId)
    .maybeSingle();
  const plan = visitRatingWritePlan({
    existing: existing
      ? { createdAt: new Date(existing.created_at), customerId: existing.customer_id }
      : null,
    customerId: params.customerId,
    now: params.now,
  });
  if (plan !== 'update' || !existing) {
    return { ok: false, reason: plan === 'wrong_customer' ? 'wrong_customer' : 'window_closed' };
  }
  const updated = await admin
    .from('tenant_visit_ratings')
    .update({ rating: params.stars, comment: params.comment })
    .eq('id', existing.id)
    .eq('tenant_id', params.tenantId)
    .select('id, created_at')
    .single();
  if (updated.error || !updated.data) return { ok: false, reason: 'unavailable' };
  await alertLowScore(admin, {
    tenantId: params.tenantId,
    visitId: params.visitId,
    visitTitle: params.visitTitle,
    rating: params.stars,
    threshold: params.threshold,
    comment: params.comment,
  });
  return {
    ok: true,
    ratingId: updated.data.id,
    createdAt: updated.data.created_at,
    rating: params.stars,
  };
}

async function alertLowScore(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    visitTitle: string;
    rating: number;
    threshold: number;
    comment: string | null;
  },
): Promise<void> {
  const { data: tenant } = await admin
    .from('tenants')
    .select('slug')
    .eq('id', params.tenantId)
    .maybeSingle();
  await notifyLowVisitRating(admin, {
    ...params,
    tenantSlug: tenant?.slug ?? null,
  }).catch((error: unknown) => {
    console.error(
      '[visitRating] alert failed:',
      error instanceof Error ? error.message : 'unknown',
    );
  });
}
