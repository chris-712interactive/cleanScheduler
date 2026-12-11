import { cookies } from 'next/headers';
import { createAdminClient } from '@/lib/supabase/server';
import { serverEnv } from '@/lib/env';
import { readVisitRatingEditCookie, VISIT_RATING_COOKIE } from '@/lib/visits/visitRatingCookie';
import {
  hashVisitRatingToken,
  parseVisitRatingStars,
  validateVisitRatingToken,
  visitRatingTokenSignature,
} from '@/lib/visits/visitRatingToken';
import { saveVisitRatingCommentAction, saveVisitRatingFromLinkAction } from '../actions';
import styles from './rate.module.scss';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Rate your visit',
  robots: { index: false, follow: false },
};

const MESSAGES: Record<string, string> = {
  tampered: 'This rating link is not valid.',
  unknown: 'This rating link is not valid.',
  expired: 'This rating link has expired.',
  reused: 'This rating link was already used.',
  invalid_stars: 'Choose a rating from 1 to 5.',
  unavailable: 'Ratings are not available for this visit yet.',
  disabled: 'This company is not collecting ratings right now.',
  not_found: 'This visit could not be found.',
  not_completed: 'This visit is not ready to rate yet.',
  consultation: 'Consultations are not rated.',
  wrong_customer: 'This rating link does not match the visit.',
  window_closed: 'The 7-day window to change this rating has ended.',
};

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function VisitRatingPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token: rawToken } = await params;
  const sp = await searchParams;
  let token = '';
  try {
    token = decodeURIComponent(rawToken).trim();
  } catch {
    token = '';
  }
  const error = firstParam(sp.error);
  const saved = firstParam(sp.saved) === '1';
  const stars = parseVisitRatingStars(firstParam(sp.stars));

  let secret = '';
  try {
    secret = serverEnv.SUPABASE_SERVICE_ROLE_KEY;
  } catch {
    secret = '';
  }
  const signatureOk = secret ? visitRatingTokenSignature(token, secret) === 'ok' : false;
  const admin = createAdminClient();
  const { data: row } = signatureOk
    ? await admin
        .from('tenant_visit_rating_tokens')
        .select('token_hash, expires_at, used_at, visit_id')
        .eq('token_hash', hashVisitRatingToken(token))
        .maybeSingle()
    : { data: null };

  const status = validateVisitRatingToken({
    token,
    secret,
    record: row
      ? {
          tokenHash: row.token_hash,
          expiresAt: new Date(row.expires_at),
          usedAt: row.used_at ? new Date(row.used_at) : null,
        }
      : null,
    now: new Date(),
  });

  const jar = await cookies();
  const ratingId = secret
    ? readVisitRatingEditCookie(jar.get(VISIT_RATING_COOKIE)?.value, secret, new Date())
    : null;
  let commentRating: { rating: number; visit_id: string } | null = null;
  if (ratingId && row) {
    const { data } = await admin
      .from('tenant_visit_ratings')
      .select('rating, visit_id')
      .eq('id', ratingId)
      .maybeSingle();
    if (data && data.visit_id === row.visit_id) commentRating = data;
  }

  const message = error ? (MESSAGES[error] ?? MESSAGES.unknown) : null;
  const showThanks = Boolean(commentRating) && (saved || status === 'reused');
  const showForm = status === 'ok' && !showThanks;

  return (
    <main className={styles.page}>
      <p className={styles.eyebrow}>Visit rating</p>
      {message ? (
        <p role="alert" className={styles.body}>
          {message}
        </p>
      ) : null}
      {showThanks && commentRating ? (
        <>
          <h1 className={styles.title}>Thank you</h1>
          <p className={styles.body}>You rated this visit {commentRating.rating} out of 5.</p>
          <form action={saveVisitRatingCommentAction} className={styles.form}>
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="stars" value={commentRating.rating} />
            <label className={styles.label} htmlFor="comment">
              Comment (optional)
              <textarea id="comment" name="comment" maxLength={2000} rows={4} />
            </label>
            <button type="submit">Save comment</button>
          </form>
        </>
      ) : null}
      {showForm ? (
        <>
          <h1 className={styles.title}>How did we do?</h1>
          <p className={styles.body}>Choose 1 to 5 stars. You can add a comment after you save.</p>
          <form action={saveVisitRatingFromLinkAction} className={styles.form}>
            <input type="hidden" name="token" value={token} />
            <fieldset className={styles.stars}>
              <legend>Stars</legend>
              {[1, 2, 3, 4, 5].map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="stars"
                    value={value}
                    defaultChecked={stars === value}
                    required
                  />
                  {value}
                </label>
              ))}
            </fieldset>
            <button type="submit">Save rating</button>
          </form>
        </>
      ) : null}
      {!showForm && !showThanks && !message ? (
        <>
          <h1 className={styles.title}>Rating link</h1>
          <p className={styles.body}>{MESSAGES[status] ?? MESSAGES.unknown}</p>
        </>
      ) : null}
    </main>
  );
}
