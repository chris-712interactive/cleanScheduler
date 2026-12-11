import { describe, expect, it } from 'vitest';
import {
  reviewRequestSendDecision,
  reviewRequestWithinCooldown,
} from '@/lib/email/reviewRequestPolicy';

const now = new Date('2026-06-15T12:00:00.000Z');
const completedAt = '2026-06-15T10:00:00.000Z';

describe('review request controls', () => {
  it('skips customers who opted out', () => {
    expect(
      reviewRequestSendDecision({
        delivery: 'completion',
        delayHours: 0,
        minDaysBetween: 30,
        completedAt,
        now,
        optedOut: true,
        alreadyLoggedForVisit: false,
        lastSentAt: null,
      }),
    ).toBe('opt_out');
  });

  it('keeps one send per visit and waits out the cooldown', () => {
    expect(
      reviewRequestSendDecision({
        delivery: 'completion',
        delayHours: 0,
        minDaysBetween: 30,
        completedAt,
        now,
        optedOut: false,
        alreadyLoggedForVisit: true,
        lastSentAt: null,
      }),
    ).toBe('already_sent');

    expect(reviewRequestWithinCooldown('2026-06-01T12:00:00.000Z', 30, now)).toBe(true);
    expect(reviewRequestWithinCooldown('2026-05-01T12:00:00.000Z', 30, now)).toBe(false);
    expect(
      reviewRequestSendDecision({
        delivery: 'cron',
        delayHours: 2,
        minDaysBetween: 30,
        completedAt,
        now,
        optedOut: false,
        alreadyLoggedForVisit: false,
        lastSentAt: '2026-06-10T12:00:00.000Z',
      }),
    ).toBe('cooldown');
  });

  it('sends immediately when the delay is zero and from the cron only after the delay', () => {
    expect(
      reviewRequestSendDecision({
        delivery: 'completion',
        delayHours: 0,
        minDaysBetween: 30,
        completedAt,
        now,
        optedOut: false,
        alreadyLoggedForVisit: false,
        lastSentAt: null,
      }),
    ).toBe('send');
    expect(
      reviewRequestSendDecision({
        delivery: 'completion',
        delayHours: 4,
        minDaysBetween: 0,
        completedAt,
        now,
        optedOut: false,
        alreadyLoggedForVisit: false,
        lastSentAt: null,
      }),
    ).toBe('wait_for_cron');
    expect(
      reviewRequestSendDecision({
        delivery: 'cron',
        delayHours: 4,
        minDaysBetween: 0,
        completedAt,
        now,
        optedOut: false,
        alreadyLoggedForVisit: false,
        lastSentAt: null,
      }),
    ).toBe('not_due');
    expect(
      reviewRequestSendDecision({
        delivery: 'cron',
        delayHours: 1,
        minDaysBetween: 0,
        completedAt,
        now,
        optedOut: false,
        alreadyLoggedForVisit: false,
        lastSentAt: null,
      }),
    ).toBe('send');
  });
});
