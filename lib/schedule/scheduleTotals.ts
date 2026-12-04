import {
  calendarDateKeyInTimeZone,
  visitTouchesCalendarDayInTimeZone,
} from '@/lib/datetime/tenantCalendarDay';
import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';
import { shiftDateKey } from '@/lib/tenant/scheduleDateRange';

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

function localMidnightMs(dateKey: string, timeZone: string): number | null {
  const iso = parseTenantDatetimeLocalToIso(`${dateKey}T00:00`, timeZone);
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** One workspace-local midnight search per date. The search walks candidate instants. */
function midnightLookup(timeZone: string): (dateKey: string) => number | null {
  const cache = new Map<string, number | null>();
  return (dateKey: string) => {
    const hit = cache.get(dateKey);
    if (hit !== undefined) return hit;
    const ms = localMidnightMs(dateKey, timeZone);
    cache.set(dateKey, ms);
    return ms;
  };
}

/** Milliseconds of this visit that fall on one workspace-local calendar day. */
export function scheduledMsOnLocalDay(
  visit: { starts_at: string; ends_at: string },
  dateKey: string,
  timeZone: string,
  midnight: (dateKey: string) => number | null = (key) => localMidnightMs(key, timeZone),
): number {
  const start = Date.parse(visit.starts_at);
  const end = Date.parse(visit.ends_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  if (!visitTouchesCalendarDayInTimeZone(visit, dateKey, timeZone)) return 0;
  const dayStart = midnight(dateKey);
  const dayEnd = midnight(shiftDateKey(dateKey, 1));
  if (dayStart == null || dayEnd == null || dayEnd <= dayStart) return 0;
  return Math.max(0, Math.min(end, dayEnd) - Math.max(start, dayStart));
}

function revenueCents(visit: ScheduleTotalVisit): number {
  const amount = visit.expectedAmountCents;
  if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) {
    return Math.round(amount);
  }
  return 0;
}

/**
 * Hours are the slice of each visit on the given local days.
 * Expected revenue is counted once, on the visit's local start day, when that day is included.
 */
export function summarizeScheduleDays(
  visits: readonly ScheduleTotalVisit[],
  dateKeys: readonly string[],
  timeZone: string,
): ScheduleTotals {
  const days = new Set(dateKeys);
  const midnight = midnightLookup(timeZone);
  let scheduledMs = 0;
  let expectedRevenueCents = 0;
  let visitCount = 0;

  for (const visit of visits) {
    if (visit.status === 'cancelled') continue;
    const start = Date.parse(visit.starts_at);
    const end = Date.parse(visit.ends_at);
    const invalid = !Number.isFinite(start) || !Number.isFinite(end) || end <= start;
    let touched = false;
    for (const dateKey of days) {
      if (invalid) {
        if (visitTouchesCalendarDayInTimeZone(visit, dateKey, timeZone)) touched = true;
        continue;
      }
      const ms = scheduledMsOnLocalDay(visit, dateKey, timeZone, midnight);
      if (ms > 0) {
        scheduledMs += ms;
        touched = true;
      }
    }
    const startKey = Number.isFinite(start)
      ? calendarDateKeyInTimeZone(timeZone, new Date(start))
      : '';
    if (startKey && days.has(startKey)) {
      expectedRevenueCents += revenueCents(visit);
    }
    if (touched) visitCount += 1;
  }

  return {
    visitCount,
    scheduledMinutes: Math.round(scheduledMs / 60_000),
    expectedRevenueCents,
  };
}

export function summarizeScheduleDay(
  visits: readonly ScheduleTotalVisit[],
  dateKey: string,
  timeZone: string,
): ScheduleTotals {
  return summarizeScheduleDays(visits, [dateKey], timeZone);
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
