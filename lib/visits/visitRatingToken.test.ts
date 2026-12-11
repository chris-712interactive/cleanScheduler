import { describe, expect, it } from 'vitest';
import {
  createVisitRatingToken,
  hashVisitRatingToken,
  lowScoreAlertDecision,
  normalizeVisitRatingComment,
  parseVisitRatingStars,
  validateVisitRatingToken,
  VISIT_RATING_EDIT_WINDOW_MS,
  VISIT_RATING_TOKEN_TTL_MS,
  visitRatingWritePlan,
} from '@/lib/visits/visitRatingToken';

const secret = 'test-rating-secret';
const now = new Date('2026-06-15T12:00:00.000Z');

describe('visit rating tokens', () => {
  it('rejects a tampered signature, an expired token, and a reused token', () => {
    const issued = createVisitRatingToken(secret);
    const record = {
      tokenHash: issued.tokenHash,
      expiresAt: new Date(now.getTime() + VISIT_RATING_TOKEN_TTL_MS),
      usedAt: null,
    };
    expect(validateVisitRatingToken({ token: issued.token, secret, record, now })).toBe('ok');

    const tampered = `${issued.token.slice(0, -1)}${issued.token.endsWith('a') ? 'b' : 'a'}`;
    expect(validateVisitRatingToken({ token: tampered, secret, record, now })).toBe('tampered');

    expect(
      validateVisitRatingToken({
        token: issued.token,
        secret,
        record: { ...record, expiresAt: new Date(now.getTime() - 1) },
        now,
      }),
    ).toBe('expired');

    expect(
      validateVisitRatingToken({
        token: issued.token,
        secret,
        record: { ...record, usedAt: now },
        now,
      }),
    ).toBe('reused');

    expect(
      validateVisitRatingToken({
        token: issued.token,
        secret,
        record: { ...record, tokenHash: hashVisitRatingToken('other') },
        now,
      }),
    ).toBe('unknown');
  });

  it('keeps one rating per visit and allows an edit only inside 7 days', () => {
    const createdAt = new Date('2026-06-01T12:00:00.000Z');
    expect(visitRatingWritePlan({ existing: null, customerId: 'customer-1', now: createdAt })).toBe(
      'create',
    );
    expect(
      visitRatingWritePlan({
        existing: { createdAt, customerId: 'customer-1' },
        customerId: 'customer-1',
        now: new Date(createdAt.getTime() + VISIT_RATING_EDIT_WINDOW_MS),
      }),
    ).toBe('update');
    expect(
      visitRatingWritePlan({
        existing: { createdAt, customerId: 'customer-1' },
        customerId: 'customer-1',
        now: new Date(createdAt.getTime() + VISIT_RATING_EDIT_WINDOW_MS + 1),
      }),
    ).toBe('window_closed');
    expect(
      visitRatingWritePlan({
        existing: { createdAt, customerId: 'customer-1' },
        customerId: 'customer-2',
        now: createdAt,
      }),
    ).toBe('wrong_customer');
  });

  it('accepts only whole stars from 1 to 5', () => {
    expect(parseVisitRatingStars(4)).toBe(4);
    expect(parseVisitRatingStars('1')).toBe(1);
    expect(parseVisitRatingStars(' 5 ')).toBe(5);
    expect(parseVisitRatingStars('4.9')).toBeNull();
    expect(parseVisitRatingStars('4abc')).toBeNull();
    expect(parseVisitRatingStars(0)).toBeNull();
    expect(parseVisitRatingStars(6)).toBeNull();
    expect(parseVisitRatingStars(4.2)).toBeNull();
    expect(parseVisitRatingStars('')).toBeNull();
  });

  it('trims a comment, strips control characters, and caps the length', () => {
    expect(normalizeVisitRatingComment('  kitchen  ')).toBe('kitchen');
    expect(normalizeVisitRatingComment('a\u0000b')).toBe('ab');
    expect(normalizeVisitRatingComment('   ')).toBeNull();
    expect(normalizeVisitRatingComment(null)).toBeNull();
    expect(normalizeVisitRatingComment('x'.repeat(2001))).toHaveLength(2000);
  });

  it('sends one low-score alert and skips a suppressed or repeated one', () => {
    expect(
      lowScoreAlertDecision({ rating: 3, threshold: 3, alreadyAlerted: false, suppressed: false }),
    ).toBe('send');
    expect(
      lowScoreAlertDecision({ rating: 4, threshold: 3, alreadyAlerted: false, suppressed: false }),
    ).toBe('skip_score');
    expect(
      lowScoreAlertDecision({ rating: 2, threshold: 3, alreadyAlerted: true, suppressed: false }),
    ).toBe('skip_deduped');
    expect(
      lowScoreAlertDecision({ rating: 1, threshold: 3, alreadyAlerted: false, suppressed: true }),
    ).toBe('skip_suppressed');
    expect(
      lowScoreAlertDecision({ rating: 1, threshold: 3, alreadyAlerted: true, suppressed: true }),
    ).toBe('skip_deduped');
  });
});
