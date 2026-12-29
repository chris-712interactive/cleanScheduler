import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';
import { parseCentsFromDollars } from '@/lib/billing/parseMoney';
import { collapseWhitespace } from '@/lib/tenant/customerImport/normalize';
import { isTruthyFlag } from '@/lib/tenant/customerImport/normalize';
import {
  SCHEDULE_IMPORT_DEFAULT_DURATION_MINUTES,
  SCHEDULE_IMPORT_DEFAULT_START,
} from '@/lib/tenant/scheduleImport/types';

export function parseMoneyCents(raw: string | null | undefined): number | null {
  const value = collapseWhitespace(raw ?? '').replace(/[$,]/g, '');
  if (!value) return null;
  return parseCentsFromDollars(value);
}

export function parseDurationMinutes(raw: string | null | undefined): number | null {
  const value = collapseWhitespace(raw ?? '').toLowerCase();
  if (!value) return null;
  const clock = value.match(/^(\d{1,2}):(\d{2})$/);
  if (clock) {
    return Number(clock[1]) * 60 + Number(clock[2]);
  }
  const hours = value.match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)$/);
  if (hours) return Math.round(Number(hours[1]) * 60);
  const minutes = value.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes)$/);
  if (minutes) return Math.round(Number(minutes[1]));
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric <= 24 ? Math.round(numeric * 60) : Math.round(numeric);
  }
  return null;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function parseClock(raw: string): { hour: number; minute: number } | null {
  const value = collapseWhitespace(raw);
  const twelve = value.match(/^(\d{1,2})(?::(\d{2}))?\s*([ap]m)$/i);
  if (twelve) {
    let hour = Number(twelve[1]);
    const minute = Number(twelve[2] ?? '0');
    const meridiem = twelve[3]!.toLowerCase();
    if (hour < 1 || hour > 12 || minute > 59) return null;
    if (meridiem === 'pm' && hour !== 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    return { hour, minute };
  }
  const twentyFour = value.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (twentyFour) {
    const hour = Number(twentyFour[1]);
    const minute = Number(twentyFour[2]);
    if (hour > 23 || minute > 59) return null;
    return { hour, minute };
  }
  return null;
}

function parseDateParts(raw: string): { year: number; month: number; day: number } | null {
  const value = collapseWhitespace(raw);
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  }
  const us = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (us) {
    const month = Number(us[1]);
    const day = Number(us[2]);
    let year = Number(us[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }
  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) {
    const date = new Date(parsed);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
  }
  return null;
}

export function splitDateAndTime(raw: string | null | undefined): {
  date: string | null;
  time: string | null;
} {
  const value = collapseWhitespace(raw ?? '');
  if (!value) return { date: null, time: null };
  const iso = value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)/i);
  if (iso) return { date: iso[1]!, time: iso[2]! };
  const us = value.match(
    /^(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})(?:[ T]+(\d{1,2}(?::\d{2})?(?::\d{2})?\s*[ap]m|\d{1,2}:\d{2}(?::\d{2})?))?/i,
  );
  if (us) return { date: us[1]!, time: us[2] ?? null };
  return { date: value, time: null };
}

export function localDateTimeToIso(
  dateRaw: string,
  timeRaw: string | null,
  timeZone: string,
): { iso: string; defaultedStartTime: boolean } | null {
  const date = parseDateParts(dateRaw);
  if (!date) return null;
  const clock = timeRaw ? parseClock(timeRaw) : null;
  const defaultedStartTime = clock == null;
  const hour = clock?.hour ?? 9;
  const minute = clock?.minute ?? 0;
  if (defaultedStartTime && timeRaw && collapseWhitespace(timeRaw)) return null;
  const local = `${date.year}-${pad(date.month)}-${pad(date.day)}T${pad(hour)}:${pad(minute)}`;
  const iso = parseTenantDatetimeLocalToIso(local, timeZone);
  if (!iso) return null;
  return { iso, defaultedStartTime };
}

export function addMinutesIso(startsAt: string, minutes: number): string {
  return new Date(new Date(startsAt).getTime() + minutes * 60_000).toISOString();
}

export function weekdayRruleCode(iso: string, timeZone: string): string | null {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(
    new Date(iso),
  );
  const map: Record<string, string> = {
    Sun: 'SU',
    Mon: 'MO',
    Tue: 'TU',
    Wed: 'WE',
    Thu: 'TH',
    Fri: 'FR',
    Sat: 'SA',
  };
  return map[weekday] ?? null;
}

export function monthDayFromIso(iso: string, timeZone: string): number | null {
  const day = new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric' }).format(new Date(iso));
  const value = Number(day);
  return Number.isFinite(value) ? value : null;
}

export type ParsedFrequency = { ok: true; rrule: string } | { ok: false; reason: string };

export function rruleFromFrequency(
  frequencyRaw: string,
  startsAt: string,
  timeZone: string,
  untilIso: string | null,
): ParsedFrequency {
  const value = collapseWhitespace(frequencyRaw).toLowerCase();
  if (!value) return { ok: false, reason: 'Frequency is missing.' };

  const weekday = weekdayRruleCode(startsAt, timeZone);
  const monthDay = monthDayFromIso(startsAt, timeZone);
  if (!weekday || monthDay == null) {
    return { ok: false, reason: 'Could not read the series start date.' };
  }

  let body: string | null = null;
  if (
    /^(weekly|every week|once a week|every 1 weeks?)$/.test(value) ||
    value === 'week' ||
    value === '1 week'
  ) {
    body = `FREQ=WEEKLY;BYDAY=${weekday};INTERVAL=1`;
  } else if (
    /^(biweekly|bi-weekly|every other week|every 2 weeks|fortnightly)$/.test(value) ||
    value === '2 weeks'
  ) {
    body = `FREQ=WEEKLY;BYDAY=${weekday};INTERVAL=2`;
  } else {
    const everyWeeks = value.match(/^every\s+(\d+)\s+weeks?$/);
    if (everyWeeks) {
      const interval = Number(everyWeeks[1]);
      if (interval >= 1 && interval <= 12) {
        body = `FREQ=WEEKLY;BYDAY=${weekday};INTERVAL=${interval}`;
      }
    }
  }
  if (!body && (/^(monthly|every month|once a month)$/.test(value) || value === 'month')) {
    body = `FREQ=MONTHLY;BYMONTHDAY=${monthDay};INTERVAL=1`;
  }
  if (!body) {
    return { ok: false, reason: `Unrecognized frequency "${frequencyRaw.trim()}".` };
  }
  if (untilIso) {
    const untilDate = new Date(untilIso);
    if (!Number.isNaN(untilDate.getTime())) {
      const until = untilDate
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d{3}Z$/, 'Z');
      return { ok: true, rrule: `${body};UNTIL=${until}` };
    }
  }
  return { ok: true, rrule: body };
}

export function isCompletedStatus(statusRaw: string | null, completedRaw: string | null): boolean {
  if (completedRaw && isTruthyFlag(completedRaw)) return true;
  const status = collapseWhitespace(statusRaw ?? '').toLowerCase();
  return (
    status === 'completed' ||
    status === 'complete' ||
    status === 'done' ||
    status === 'finished' ||
    status === 'invoiced'
  );
}

export function isCancelledStatus(statusRaw: string | null): boolean {
  const status = collapseWhitespace(statusRaw ?? '').toLowerCase();
  return (
    status === 'cancelled' ||
    status === 'canceled' ||
    status === 'cancel' ||
    status === 'void' ||
    status === 'deleted'
  );
}

export function defaultDurationMinutes(jobTypeMinutes: number | null): number {
  if (jobTypeMinutes && jobTypeMinutes > 0) return jobTypeMinutes;
  return SCHEDULE_IMPORT_DEFAULT_DURATION_MINUTES;
}

export { SCHEDULE_IMPORT_DEFAULT_START };
