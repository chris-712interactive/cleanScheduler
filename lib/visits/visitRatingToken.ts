import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const VISIT_RATING_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const VISIT_RATING_EDIT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const VISIT_RATING_COMMENT_MAX = 2000;

const TOKEN_RE = /^([A-Za-z0-9_-]{20,200})\.([A-Za-z0-9_-]{20,200})$/;

export type VisitRatingTokenStatus = 'ok' | 'tampered' | 'expired' | 'reused' | 'unknown';

export type VisitRatingTokenRecord = {
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
};

export function hashVisitRatingToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createVisitRatingToken(
  secret: string,
  random: Buffer = randomBytes(32),
): { token: string; tokenHash: string } {
  const body = random.toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  const token = `${body}.${sig}`;
  return { token, tokenHash: hashVisitRatingToken(token) };
}

export function visitRatingTokenSignature(token: string, secret: string): 'ok' | 'tampered' {
  const match = TOKEN_RE.exec(token);
  if (!match) return 'tampered';
  const body = match[1] ?? '';
  const sig = match[2] ?? '';
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return 'tampered';
  }
  return 'ok';
}

export function validateVisitRatingToken(input: {
  token: string;
  secret: string;
  record: VisitRatingTokenRecord | null;
  now: Date;
}): VisitRatingTokenStatus {
  if (visitRatingTokenSignature(input.token, input.secret) !== 'ok') return 'tampered';
  if (!input.record) return 'unknown';
  if (input.record.tokenHash !== hashVisitRatingToken(input.token)) return 'unknown';
  if (input.record.expiresAt.getTime() <= input.now.getTime()) return 'expired';
  if (input.record.usedAt) return 'reused';
  return 'ok';
}

export type VisitRatingWritePlan = 'create' | 'update' | 'window_closed' | 'wrong_customer';

/** One rating row per visit. A later write is an edit only inside 7 days. */
export function visitRatingWritePlan(input: {
  existing: { createdAt: Date; customerId: string } | null;
  customerId: string;
  now: Date;
}): VisitRatingWritePlan {
  if (!input.existing) return 'create';
  if (input.existing.customerId !== input.customerId) return 'wrong_customer';
  if (input.now.getTime() > input.existing.createdAt.getTime() + VISIT_RATING_EDIT_WINDOW_MS) {
    return 'window_closed';
  }
  return 'update';
}

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Trim, drop control characters other than tab and newline, and cap the length. */
export function normalizeVisitRatingComment(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(CONTROL_CHARS, '').trim();
  if (!text) return null;
  return text.slice(0, VISIT_RATING_COMMENT_MAX);
}

/** Whole stars only. "4.9" and "4abc" are rejected, not truncated to 4. */
export function parseVisitRatingStars(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1 || raw > 5) return null;
    return raw;
  }
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!/^[1-5]$/.test(text)) return null;
  return Number(text);
}

export type LowScoreAlertDecision = 'send' | 'skip_score' | 'skip_deduped' | 'skip_suppressed';

/** One office alert per visit. Suppression skips the provider and still counts as handled. */
export function lowScoreAlertDecision(input: {
  rating: number;
  threshold: number;
  alreadyAlerted: boolean;
  suppressed: boolean;
}): LowScoreAlertDecision {
  if (input.rating > input.threshold) return 'skip_score';
  if (input.alreadyAlerted) return 'skip_deduped';
  if (input.suppressed) return 'skip_suppressed';
  return 'send';
}
