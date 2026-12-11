import { createHmac, timingSafeEqual } from 'node:crypto';
import { VISIT_RATING_EDIT_WINDOW_MS } from '@/lib/visits/visitRatingToken';

export const VISIT_RATING_COOKIE = 'cs_visit_rating';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

/** HttpOnly cookie after a token is used. It carries the rating id, not the visit or tenant. */
export function signVisitRatingEditCookie(
  ratingId: string,
  createdAtMs: number,
  secret: string,
): string {
  const exp = createdAtMs + VISIT_RATING_EDIT_WINDOW_MS;
  const payload = `${ratingId}.${exp}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function readVisitRatingEditCookie(
  value: string | undefined,
  secret: string,
  now: Date,
): string | null {
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const ratingId = parts[0] ?? '';
  const expRaw = parts[1] ?? '';
  const sig = parts[2] ?? '';
  if (!UUID_RE.test(ratingId)) return null;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= now.getTime()) return null;
  const payload = `${ratingId}.${expRaw}`;
  const expected = sign(payload, secret);
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }
  return ratingId;
}

export function visitRatingCookieSecure(): boolean {
  const host = process.env.NEXT_PUBLIC_APP_DOMAIN ?? '';
  if (host.includes('localhost') || host.includes('lvh.me') || host.includes('127.0.0.1')) {
    return false;
  }
  return process.env.NODE_ENV === 'production';
}
