export type ScheduleTotalVisit = {
  starts_at: string;
  ends_at: string;
  status: string;
  expectedAmountCents: number | null;
};

export type ScheduleTotals = {
  visitCount: number;
  scheduledMinutes: number;
  expectedRevenueCents: number;
};

/** Hours and expected revenue for visits that are still on the calendar. */
export function summarizeScheduleVisits(visits: readonly ScheduleTotalVisit[]): ScheduleTotals {
  let scheduledMs = 0;
  let expectedRevenueCents = 0;
  let visitCount = 0;

  for (const visit of visits) {
    if (visit.status === 'cancelled') continue;
    visitCount += 1;
    const start = Date.parse(visit.starts_at);
    const end = Date.parse(visit.ends_at);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      scheduledMs += end - start;
    }
    const amount = visit.expectedAmountCents;
    if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) {
      expectedRevenueCents += Math.round(amount);
    }
  }

  return {
    visitCount,
    scheduledMinutes: Math.round(scheduledMs / 60_000),
    expectedRevenueCents,
  };
}

/** `90` minutes is `1 hr 30 min`. A zero total stays `0 hr`. */
export function formatScheduledHours(scheduledMinutes: number): string {
  if (!Number.isFinite(scheduledMinutes) || scheduledMinutes <= 0) return '0 hr';
  const minutes = Math.round(scheduledMinutes);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} hr`;
  return `${hours} hr ${rest} min`;
}
