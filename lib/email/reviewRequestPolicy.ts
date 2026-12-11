export type ReviewRequestDelivery = 'completion' | 'cron';

export type ReviewRequestDecision =
  'send' | 'opt_out' | 'already_sent' | 'cooldown' | 'wait_for_cron' | 'not_due' | 'delay_zero';

export function reviewRequestWithinCooldown(
  lastSentAt: string | null,
  minDaysBetween: number,
  now: Date,
): boolean {
  if (!lastSentAt) return false;
  const days = Math.max(0, Math.trunc(minDaysBetween));
  if (days === 0) return false;
  const last = new Date(lastSentAt).getTime();
  if (!Number.isFinite(last)) return false;
  return now.getTime() - last < days * 24 * 60 * 60 * 1000;
}

export function reviewRequestIsDue(completedAt: string, delayHours: number, now: Date): boolean {
  const completed = new Date(completedAt).getTime();
  if (!Number.isFinite(completed)) return false;
  const delay = Math.max(0, delayHours);
  return now.getTime() >= completed + delay * 60 * 60 * 1000;
}

/**
 * Delay 0 sends during completion. A positive delay waits for the hourly cron.
 * Opt-out and the per-customer cooldown always win. The visit log still dedupes one send.
 */
export function reviewRequestSendDecision(input: {
  delivery: ReviewRequestDelivery;
  delayHours: number;
  minDaysBetween: number;
  completedAt: string;
  now: Date;
  optedOut: boolean;
  alreadyLoggedForVisit: boolean;
  lastSentAt: string | null;
}): ReviewRequestDecision {
  if (input.optedOut) return 'opt_out';
  if (input.alreadyLoggedForVisit) return 'already_sent';
  if (reviewRequestWithinCooldown(input.lastSentAt, input.minDaysBetween, input.now)) {
    return 'cooldown';
  }

  const delayHours = Math.max(0, input.delayHours);
  if (input.delivery === 'completion') {
    return delayHours > 0 ? 'wait_for_cron' : 'send';
  }
  if (delayHours <= 0) return 'delay_zero';
  return reviewRequestIsDue(input.completedAt, delayHours, input.now) ? 'send' : 'not_due';
}
