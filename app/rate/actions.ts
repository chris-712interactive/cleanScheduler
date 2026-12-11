'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { serverEnv } from '@/lib/env';
import { redeemVisitRatingToken } from '@/lib/visits/redeemVisitRatingToken';
import { saveVisitRating } from '@/lib/visits/saveVisitRating';
import {
  signVisitRatingEditCookie,
  VISIT_RATING_COOKIE,
  visitRatingCookieSecure,
  readVisitRatingEditCookie,
} from '@/lib/visits/visitRatingCookie';
import { hashVisitRatingToken } from '@/lib/visits/visitRatingToken';
import { VISIT_RATING_EDIT_WINDOW_MS } from '@/lib/visits/visitRatingToken';

function ratingPath(token: string, query: string): string {
  return `/rate/${encodeURIComponent(token)}${query}`;
}

export async function saveVisitRatingFromLinkAction(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '').trim();
  const stars = formData.get('stars');
  if (!token) redirect('/rate/invalid?error=tampered');
  const saved = await redeemVisitRatingToken(createAdminClient(), { token, stars });
  if (!saved.ok) redirect(ratingPath(token, `?error=${saved.reason}`));
  try {
    const createdAt = new Date(saved.createdAt).getTime();
    const jar = await cookies();
    jar.set(
      VISIT_RATING_COOKIE,
      signVisitRatingEditCookie(saved.ratingId, createdAt, serverEnv.SUPABASE_SERVICE_ROLE_KEY),
      {
        httpOnly: true,
        sameSite: 'lax',
        secure: visitRatingCookieSecure(),
        path: '/rate',
        maxAge: Math.ceil(VISIT_RATING_EDIT_WINDOW_MS / 1000),
      },
    );
  } catch (error) {
    console.error(
      '[visitRating] cookie failed:',
      error instanceof Error ? error.message : 'unknown',
    );
  }
  redirect(ratingPath(token, '?saved=1'));
}

export async function saveVisitRatingCommentAction(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '').trim();
  const comment = String(formData.get('comment') ?? '');
  const stars = formData.get('stars');
  if (!token) redirect('/rate/invalid?error=tampered');
  const jar = await cookies();
  let ratingId: string | null = null;
  try {
    ratingId = readVisitRatingEditCookie(
      jar.get(VISIT_RATING_COOKIE)?.value,
      serverEnv.SUPABASE_SERVICE_ROLE_KEY,
      new Date(),
    );
  } catch {
    ratingId = null;
  }
  if (!ratingId) redirect(ratingPath(token, '?error=reused'));

  const admin = createAdminClient();
  const { data: rating } = await admin
    .from('tenant_visit_ratings')
    .select('id, tenant_id, visit_id, customer_id')
    .eq('id', ratingId)
    .maybeSingle();
  const { data: tokenRow } = await admin
    .from('tenant_visit_rating_tokens')
    .select('visit_id')
    .eq('token_hash', hashVisitRatingToken(token))
    .maybeSingle();
  if (!rating || !tokenRow || rating.visit_id !== tokenRow.visit_id) {
    redirect(ratingPath(token, '?error=reused'));
  }
  const saved = await saveVisitRating(admin, {
    tenantId: rating.tenant_id,
    visitId: rating.visit_id,
    customerId: rating.customer_id,
    stars,
    comment,
    source: 'email',
  });
  if (!saved.ok) redirect(ratingPath(token, `?error=${saved.reason}`));
  redirect(ratingPath(token, '?saved=1'));
}
