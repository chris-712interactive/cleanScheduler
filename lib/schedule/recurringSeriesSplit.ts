import { rrulestr } from 'rrule';
import { isoToLocalDatetimeLocalValue } from '@/lib/datetime/isoToLocalDatetimeLocalValue';
import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';

/**
 * Scope for an office edit of one visit that belongs to a recurring series.
 * `occurrence` changes that visit only. `future` ends the old series before
 * that visit and starts a new series from the edited visit.
 */
export type RecurringEditScope = 'occurrence' | 'future';

export type SplitVisit = {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  checkedInAt: string | null;
  /** Set when a completion invoice or any tenant invoice points at the visit. */
  invoiced: boolean;
};

export type SeriesSplitRewrite = {
  id: string;
  startsAt: string;
  endsAt: string;
  /**
   * True when this visit was moved off the series grid. Its window is kept.
   * Crew, notes, and price edits still apply to it.
   */
  preserveWindow: boolean;
};

export type SeriesSplitPlan =
  | {
      ok: true;
      oldRrule: string;
      /** The edited visit is the first occurrence, so the old series is turned off. */
      deactivateOldSeries: boolean;
      newRrule: string;
      newAnchorStartsAt: string;
      newDurationMinutes: number;
      rewrites: SeriesSplitRewrite[];
      kept: Array<{ id: string; reason: 'before-split' | 'protected' }>;
      /** Original instants the old series must not materialize again. */
      oldSkips: string[];
      /**
       * Instants on the new series the materializer must skip. Used when a
       * kept exception or a protected visit does not land on the series occurrence.
       */
      newSkips: string[];
    }
  | { ok: false; error: string };

const WEEKDAY_CODE = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

type RruleParts = Record<string, string>;

export function parseRecurringEditScope(raw: string | null | undefined): RecurringEditScope | null {
  const value = raw?.trim().toLowerCase() ?? '';
  if (value === 'occurrence') return 'occurrence';
  if (value === 'future') return 'future';
  return null;
}

export function parseRruleParts(rrule: string): RruleParts {
  const parts: RruleParts = {};
  for (const piece of rrule.split(';')) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    parts[trimmed.slice(0, eq).trim().toUpperCase()] = trimmed
      .slice(eq + 1)
      .trim()
      .toUpperCase();
  }
  return parts;
}

type ZonedCivil = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
};

function safeTimeZone(timeZone: string): string {
  const tz = timeZone.trim();
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz || 'UTC' });
    return tz || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function zonedCivil(iso: string, timeZone: string): ZonedCivil | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value;
  const year = Number(value('year'));
  const month = Number(value('month'));
  const day = Number(value('day'));
  const hour = Number(value('hour'));
  const minute = Number(value('minute'));
  const weekdayLabel = value('weekday');
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekdayLabel ?? '');
  if (![year, month, day, hour, minute].every((n) => Number.isFinite(n)) || weekday < 0)
    return null;
  return { year, month, day, hour, minute, weekday };
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function civilToIso(
  civil: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): string | null {
  return parseTenantDatetimeLocalToIso(
    `${civil.year}-${pad(civil.month)}-${pad(civil.day)}T${pad(civil.hour)}:${pad(civil.minute)}`,
    timeZone,
  );
}

function calendarDayNumber(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function addCalendarDays(
  civil: { year: number; month: number; day: number },
  delta: number,
): { year: number; month: number; day: number } {
  const utc = new Date(Date.UTC(civil.year, civil.month - 1, civil.day));
  utc.setUTCDate(utc.getUTCDate() + delta);
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

function instantMs(iso: string): number | null {
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function utcCompact(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function dtstartIcalLine(date: Date): string {
  return utcCompact(date);
}

/** Last calendar day of a month. `month` is 1–12. */
export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Day-of-month that exists. 31 in February is the 28th or 29th.
 * Negative values count from the end: -1 is the last day.
 */
export function clampMonthDay(year: number, month: number, day: number): number {
  const last = lastDayOfMonth(year, month);
  if (day < 0) return Math.min(last, Math.max(1, last + day + 1));
  return Math.min(last, Math.max(1, day));
}

function parseUtcCompact(value: string): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value.trim());
  if (!match) return null;
  return new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
    ),
  );
}

const WALL_CLOCK_PAD_MS = 36 * 60 * 60 * 1000;

function civilLabel(civil: {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}): string {
  return `${civil.year}-${pad(civil.month)}-${pad(civil.day)}T${pad(civil.hour)}:${pad(civil.minute)}`;
}

function addCivilMinutes(
  civil: { year: number; month: number; day: number; hour: number; minute: number },
  minutes: number,
): { year: number; month: number; day: number; hour: number; minute: number } {
  const utc = new Date(
    Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute + minutes),
  );
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
    day: utc.getUTCDate(),
    hour: utc.getUTCHours(),
    minute: utc.getUTCMinutes(),
  };
}

function sameWallClock(
  iso: string,
  civil: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): boolean {
  return isoToLocalDatetimeLocalValue(iso, timeZone) === civilLabel(civil);
}

function zoneOffsetMs(utcMs: number, timeZone: string): number | null {
  const civil = zonedCivil(new Date(utcMs).toISOString(), timeZone);
  if (!civil) return null;
  const localAsUtc = Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute, 0);
  return localAsUtc - utcMs;
}

function preferEarlierInstant(
  iso: string,
  civil: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): string {
  const ms = new Date(iso).getTime();
  let best = ms;
  for (const minutes of [30, 60, 90, 120]) {
    const earlier = ms - minutes * 60_000;
    if (earlier < best && sameWallClock(new Date(earlier).toISOString(), civil, timeZone)) {
      best = earlier;
    }
  }
  return new Date(best).toISOString();
}

/**
 * Civil time in `timeZone` to a UTC instant.
 *
 * A repeated hour (fall back) uses the earlier instant: the first time that
 * clock time occurs. A missing hour (spring forward) moves forward by the
 * length of the gap, so 2:30 becomes 3:30 when one hour is skipped. This is
 * the same choice as `Temporal`'s `compatible` disambiguation.
 */
function wallClockToUtcIso(
  civil: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
  allowGapShift = true,
): string | null {
  const localAsUtc = Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute, 0);
  const offGuess = zoneOffsetMs(localAsUtc, timeZone);
  if (offGuess == null) return null;
  const utc1 = localAsUtc - offGuess;
  const off1 = zoneOffsetMs(utc1, timeZone);
  if (off1 == null) return null;
  if (off1 === offGuess && sameWallClock(new Date(utc1).toISOString(), civil, timeZone)) {
    return preferEarlierInstant(new Date(utc1).toISOString(), civil, timeZone);
  }
  const utc2 = localAsUtc - off1;
  const candidates = [utc1, utc2].filter((ms) =>
    sameWallClock(new Date(ms).toISOString(), civil, timeZone),
  );
  if (candidates.length > 0) {
    return new Date(Math.min(...candidates)).toISOString();
  }
  if (!allowGapShift) return null;
  const shift = Math.abs(off1 - offGuess);
  if (shift === 0 || shift > 3 * 60 * 60 * 1000) return null;
  return wallClockToUtcIso(addCivilMinutes(civil, Math.round(shift / 60_000)), timeZone, false);
}

function withinOccurrenceWindow(
  ms: number,
  anchorMs: number,
  from: Date,
  until: Date,
  ruleUntil: Date | null,
): boolean {
  if (ms < anchorMs || ms < from.getTime() || ms > until.getTime()) return false;
  return ruleUntil == null || ms <= ruleUntil.getTime();
}

/**
 * Months the RRULE skips because BYMONTHDAY does not exist.
 * The instant keeps the anchor's wall-clock time, on the last valid day.
 */
function clampedMonthlyStarts(params: {
  anchorCivil: ZonedCivil;
  anchorMs: number;
  byMonthDay: number;
  interval: number;
  from: Date;
  until: Date;
  ruleUntil: Date | null;
  timeZone: string;
  existing: Set<number>;
}): string[] {
  const startIndex = params.anchorCivil.year * 12 + (params.anchorCivil.month - 1);
  const extras: string[] = [];
  let year = params.anchorCivil.year;
  let month = params.anchorCivil.month;
  for (let step = 0; step < 240; step += 1) {
    const index = year * 12 + (month - 1);
    const delta = index - startIndex;
    if (delta >= 0 && delta % params.interval === 0) {
      const last = lastDayOfMonth(year, month);
      const requested = params.byMonthDay < 0 ? last + params.byMonthDay + 1 : params.byMonthDay;
      if (requested > last || requested < 1) {
        const day = clampMonthDay(year, month, params.byMonthDay);
        const iso = wallClockToUtcIso(
          {
            year,
            month,
            day,
            hour: params.anchorCivil.hour,
            minute: params.anchorCivil.minute,
          },
          params.timeZone,
        );
        if (iso) {
          const ms = new Date(iso).getTime();
          if (
            withinOccurrenceWindow(
              ms,
              params.anchorMs,
              params.from,
              params.until,
              params.ruleUntil,
            ) &&
            !params.existing.has(ms)
          ) {
            extras.push(iso);
            params.existing.add(ms);
          }
        }
      }
    }
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    if (Date.UTC(year, month - 1, 1) > params.until.getTime() + 40 * 86_400_000) break;
  }
  return extras;
}

/**
 * Occurrences between two instants. The RRULE is expanded in `timeZone` so the
 * wall clock stays fixed across DST, then each occurrence is stored as UTC.
 * Omitted `timeZone` means UTC. A missing local hour moves forward by the gap.
 * A repeated local hour uses the earlier instant. Monthly BYMONTHDAY rules add
 * the last valid day of a short month at that same wall clock.
 */
export function seriesOccurrenceStarts(params: {
  rruleDefinition: string;
  anchorStartsAt: string;
  from: Date;
  until: Date;
  timeZone?: string;
}): string[] {
  const anchor = new Date(params.anchorStartsAt);
  if (Number.isNaN(anchor.getTime())) return [];
  const definition = params.rruleDefinition.trim();
  if (!definition) return [];
  const timeZone = safeTimeZone(params.timeZone ?? 'UTC');
  const anchorCivil = zonedCivil(params.anchorStartsAt, timeZone);
  if (!anchorCivil) return [];

  const parts = parseRruleParts(definition);
  const ruleUntil = parts.UNTIL ? parseUtcCompact(parts.UNTIL) : null;
  const floatingRule =
    parts.UNTIL && ruleUntil
      ? rruleKeysInOrder(definition)
          .filter((key) => key !== 'UNTIL')
          .map((key) => `${key}=${parts[key]}`)
          .join(';')
      : definition;
  if (!floatingRule) return [];

  const floatingAnchor = new Date(
    Date.UTC(
      anchorCivil.year,
      anchorCivil.month - 1,
      anchorCivil.day,
      anchorCivil.hour,
      anchorCivil.minute,
      0,
    ),
  );
  const full = `DTSTART:${dtstartIcalLine(floatingAnchor)}\nRRULE:${floatingRule}`;
  const rule = rrulestr(full, { tzid: 'UTC' });
  const generated: string[] = [];
  const existing = new Set<number>();
  for (const dt of rule.between(
    new Date(params.from.getTime() - WALL_CLOCK_PAD_MS),
    new Date(params.until.getTime() + WALL_CLOCK_PAD_MS),
    true,
  )) {
    const iso = wallClockToUtcIso(
      {
        year: dt.getUTCFullYear(),
        month: dt.getUTCMonth() + 1,
        day: dt.getUTCDate(),
        hour: dt.getUTCHours(),
        minute: dt.getUTCMinutes(),
      },
      timeZone,
    );
    if (!iso) continue;
    const ms = new Date(iso).getTime();
    if (!withinOccurrenceWindow(ms, anchor.getTime(), params.from, params.until, ruleUntil))
      continue;
    if (existing.has(ms)) continue;
    existing.add(ms);
    generated.push(iso);
  }

  const byMonthDay = Number(parts.BYMONTHDAY);
  if (parts.FREQ !== 'MONTHLY' || !Number.isFinite(byMonthDay) || byMonthDay === 0) {
    return generated.sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  }
  const interval = Number(parts.INTERVAL || '1');
  const extras = clampedMonthlyStarts({
    anchorCivil,
    anchorMs: anchor.getTime(),
    byMonthDay,
    interval: Number.isFinite(interval) && interval > 0 ? interval : 1,
    from: params.from,
    until: params.until,
    ruleUntil,
    timeZone,
    existing,
  });
  return [...generated, ...extras].sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
}

function rruleKeysInOrder(rrule: string): string[] {
  const keys: string[] = [];
  for (const piece of rrule.split(';')) {
    const key = piece.split('=')[0]?.trim().toUpperCase() ?? '';
    if (!key || keys.includes(key)) continue;
    keys.push(key);
  }
  return keys;
}

export function endSeriesBefore(rrule: string, splitStartsAt: string): string {
  const parts = parseRruleParts(rrule);
  delete parts.COUNT;
  const until = utcCompact(new Date(new Date(splitStartsAt).getTime() - 1000));
  const keys = rruleKeysInOrder(rrule).filter((key) => key !== 'COUNT' && key !== 'UNTIL');
  return [...keys.map((key) => `${key}=${parts[key]}`), `UNTIL=${until}`].join(';');
}

export function openSeriesRrule(rrule: string, editedStartsAt: string, timeZone: string): string {
  const parts = parseRruleParts(rrule);
  delete parts.UNTIL;
  delete parts.COUNT;
  const civil = zonedCivil(editedStartsAt, timeZone);
  if (civil && parts.FREQ === 'WEEKLY' && parts.BYDAY) {
    const code = WEEKDAY_CODE[civil.weekday];
    if (code) parts.BYDAY = code;
  }
  if (civil && parts.FREQ === 'MONTHLY' && parts.BYMONTHDAY) {
    parts.BYMONTHDAY = String(civil.day);
  }
  const keys = rruleKeysInOrder(rrule).filter((key) => parts[key]);
  return keys.map((key) => `${key}=${parts[key]}`).join(';');
}

function isProtected(visit: SplitVisit): boolean {
  return visit.status !== 'scheduled' || visit.checkedInAt != null || visit.invoiced;
}

function dayDistance(left: string, right: string, timeZone: string): number | null {
  const a = zonedCivil(left, timeZone);
  const b = zonedCivil(right, timeZone);
  if (!a || !b) return null;
  return Math.abs(
    calendarDayNumber(a.year, a.month, a.day) - calendarDayNumber(b.year, b.month, b.day),
  );
}

function sameLocalMonth(left: string, right: string, timeZone: string): boolean {
  const a = zonedCivil(left, timeZone);
  const b = zonedCivil(right, timeZone);
  if (!a || !b) return false;
  return a.year === b.year && a.month === b.month;
}

/**
 * Explicitly moved visits keep their window. A future visit counts as moved when
 * a skip row still points at it, or its start is not an occurrence of the old rule.
 * The nearest on-grid slot within 3 days (weekly) or the same month (monthly) is
 * skipped on the new series so the materializer does not add a second visit.
 * A move farther than that is kept and does not suppress another occurrence.
 */
function matchesSeriesLocalSlot(
  visitStartsAt: string,
  anchorStartsAt: string,
  rrule: string,
  timeZone: string,
): boolean {
  const visitCivil = zonedCivil(visitStartsAt, timeZone);
  const anchorCivil = zonedCivil(anchorStartsAt, timeZone);
  if (!visitCivil || !anchorCivil) return false;
  if (visitCivil.hour !== anchorCivil.hour || visitCivil.minute !== anchorCivil.minute)
    return false;
  const parts = parseRruleParts(rrule);
  if (parts.FREQ === 'WEEKLY' && parts.BYDAY) {
    const code = WEEKDAY_CODE[visitCivil.weekday];
    return code != null && parts.BYDAY.split(',').includes(code);
  }
  if (parts.FREQ === 'MONTHLY' && parts.BYMONTHDAY) {
    return String(visitCivil.day) === parts.BYMONTHDAY;
  }
  return false;
}

/**
 * A future visit keeps its window when a skip row points at it, or when it is
 * neither a series occurrence nor the series' local weekday and time. Local
 * time is the match so a 9:00 AM visit stays on the series across DST.
 */
function isMovedVisit(
  visit: SplitVisit,
  movedVisitIds: ReadonlySet<string>,
  gridMs: ReadonlySet<number>,
  anchorStartsAt: string,
  rrule: string,
  timeZone: string,
): boolean {
  if (movedVisitIds.has(visit.id)) return true;
  const start = instantMs(visit.startsAt);
  if (start != null && gridMs.has(start)) return false;
  return !matchesSeriesLocalSlot(visit.startsAt, anchorStartsAt, rrule, timeZone);
}

function nearestOccurrence(params: {
  targetStartsAt: string;
  occurrences: readonly string[];
  timeZone: string;
  freq: string;
  claimed: Set<number>;
}): string | null {
  const maxDays = params.freq === 'MONTHLY' ? 20 : params.freq === 'WEEKLY' ? 3 : 0;
  if (maxDays === 0) return null;
  let best: { iso: string; delta: number } | null = null;
  for (const iso of params.occurrences) {
    const ms = instantMs(iso);
    if (ms == null || params.claimed.has(ms)) continue;
    if (params.freq === 'MONTHLY' && !sameLocalMonth(params.targetStartsAt, iso, params.timeZone)) {
      continue;
    }
    const delta = dayDistance(params.targetStartsAt, iso, params.timeZone);
    if (delta == null || delta > maxDays) continue;
    if (!best || delta < best.delta) best = { iso, delta };
  }
  return best?.iso ?? null;
}

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function shiftWindow(params: {
  visitStartsAt: string;
  splitStartsAt: string;
  editedStartsAt: string;
  durationMinutes: number;
  timeZone: string;
  rruleDefinition: string;
}): { startsAt: string; endsAt: string } | null {
  const splitCivil = zonedCivil(params.splitStartsAt, params.timeZone);
  const editedCivil = zonedCivil(params.editedStartsAt, params.timeZone);
  const visitCivil = zonedCivil(params.visitStartsAt, params.timeZone);
  if (!splitCivil || !editedCivil || !visitCivil) return null;
  const monthly = parseRruleParts(params.rruleDefinition).FREQ === 'MONTHLY';
  let year = visitCivil.year;
  let month = visitCivil.month;
  let day = visitCivil.day;
  if (monthly) {
    const delta =
      monthIndex(editedCivil.year, editedCivil.month) -
      monthIndex(splitCivil.year, splitCivil.month);
    const next = monthIndex(visitCivil.year, visitCivil.month) + delta;
    year = Math.floor(next / 12);
    month = (next % 12) + 1;
    day = clampMonthDay(year, month, editedCivil.day);
  } else {
    const dayDelta =
      calendarDayNumber(editedCivil.year, editedCivil.month, editedCivil.day) -
      calendarDayNumber(splitCivil.year, splitCivil.month, splitCivil.day);
    const shiftedDay = addCalendarDays(visitCivil, dayDelta);
    year = shiftedDay.year;
    month = shiftedDay.month;
    day = shiftedDay.day;
  }
  const startsAt = civilToIso(
    { year, month, day, hour: editedCivil.hour, minute: editedCivil.minute },
    params.timeZone,
  );
  if (!startsAt) return null;
  const endsAt = new Date(
    new Date(startsAt).getTime() + params.durationMinutes * 60_000,
  ).toISOString();
  return { startsAt, endsAt };
}

export function planRecurringSeriesSplit(input: {
  timeZone: string;
  rruleDefinition: string;
  anchorStartsAt: string;
  editedVisitId: string;
  splitStartsAt: string;
  editedStartsAt: string;
  editedEndsAt: string;
  visits: readonly SplitVisit[];
  movedVisitIds: readonly string[];
  /** How far past the latest visit to expand the RRULE when looking for slots. */
  horizonDays?: number;
}): SeriesSplitPlan {
  const splitMs = instantMs(input.splitStartsAt);
  const editedStartMs = instantMs(input.editedStartsAt);
  const editedEndMs = instantMs(input.editedEndsAt);
  const anchorMs = instantMs(input.anchorStartsAt);
  if (splitMs == null || editedStartMs == null || editedEndMs == null || anchorMs == null) {
    return { ok: false, error: 'That visit time is not valid.' };
  }
  if (editedEndMs <= editedStartMs) {
    return { ok: false, error: 'End time must be after start time.' };
  }
  const durationMinutes = Math.round((editedEndMs - editedStartMs) / 60_000);
  if (durationMinutes < 1 || durationMinutes > 24 * 60) {
    return { ok: false, error: 'Visit length must be between 1 minute and 24 hours.' };
  }

  const edited = input.visits.find((visit) => visit.id === input.editedVisitId);
  if (!edited) return { ok: false, error: 'Visit not found on this series.' };
  if (isProtected(edited)) {
    return {
      ok: false,
      error:
        'Completed, checked-in, or invoiced visits stay as they are. Choose an upcoming visit.',
    };
  }

  const horizonDays = Math.min(120, Math.max(1, input.horizonDays ?? 60));
  const latestMs = input.visits.reduce((max, visit) => {
    const ms = instantMs(visit.startsAt) ?? 0;
    return Math.max(max, ms);
  }, splitMs);
  const from = new Date(anchorMs - 86_400_000);
  const until = new Date(latestMs + (horizonDays + 21) * 86_400_000);

  let oldGrid: string[] = [];
  let legacyGrid: string[] = [];
  let newRrule = '';
  let newGrid: string[] = [];
  try {
    oldGrid = seriesOccurrenceStarts({
      rruleDefinition: input.rruleDefinition,
      anchorStartsAt: input.anchorStartsAt,
      from,
      until,
      timeZone: input.timeZone,
    });
    // Rows saved before wall-clock expansion sit on this UTC grid. They are
    // still this series, so an edit does not treat them as moved exceptions.
    legacyGrid = seriesOccurrenceStarts({
      rruleDefinition: input.rruleDefinition,
      anchorStartsAt: input.anchorStartsAt,
      from,
      until,
    });
    newRrule = openSeriesRrule(input.rruleDefinition, input.editedStartsAt, input.timeZone);
    newGrid = seriesOccurrenceStarts({
      rruleDefinition: newRrule,
      anchorStartsAt: input.editedStartsAt,
      from,
      until,
      timeZone: input.timeZone,
    });
  } catch {
    return { ok: false, error: 'This repeat rule cannot be split.' };
  }

  const freq = parseRruleParts(input.rruleDefinition).FREQ ?? '';
  const gridMs = new Set(
    [...oldGrid, ...legacyGrid]
      .map((iso) => instantMs(iso))
      .filter((ms): ms is number => ms != null),
  );
  const movedIds = new Set(input.movedVisitIds);
  const rewrites: SeriesSplitRewrite[] = [];
  const kept: Array<{ id: string; reason: 'before-split' | 'protected' }> = [];
  const oldSkipMs = new Set<number>();
  const protectedFuture: SplitVisit[] = [];

  for (const visit of input.visits) {
    const start = instantMs(visit.startsAt);
    if (start == null) return { ok: false, error: 'That visit time is not valid.' };
    if (start < splitMs) {
      kept.push({ id: visit.id, reason: 'before-split' });
      continue;
    }
    if (visit.id !== input.editedVisitId && isProtected(visit)) {
      kept.push({ id: visit.id, reason: 'protected' });
      protectedFuture.push(visit);
      const original = instantMs(visit.startsAt);
      if (original != null) oldSkipMs.add(original);
      continue;
    }

    const preserveWindow =
      visit.id !== input.editedVisitId &&
      isMovedVisit(
        visit,
        movedIds,
        gridMs,
        input.anchorStartsAt,
        input.rruleDefinition,
        input.timeZone,
      );
    if (visit.id === input.editedVisitId) {
      rewrites.push({
        id: visit.id,
        startsAt: new Date(editedStartMs).toISOString(),
        endsAt: new Date(editedEndMs).toISOString(),
        preserveWindow: false,
      });
    } else if (preserveWindow) {
      rewrites.push({
        id: visit.id,
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(visit.endsAt).toISOString(),
        preserveWindow: true,
      });
    } else {
      const shifted = shiftWindow({
        visitStartsAt: visit.startsAt,
        splitStartsAt: input.splitStartsAt,
        editedStartsAt: input.editedStartsAt,
        durationMinutes,
        timeZone: input.timeZone,
        rruleDefinition: input.rruleDefinition,
      });
      if (!shifted) {
        return {
          ok: false,
          error: 'That time does not exist in this workspace timezone. Choose another time.',
        };
      }
      rewrites.push({ id: visit.id, ...shifted, preserveWindow: false });
    }

    oldSkipMs.add(start);
    if (preserveWindow) {
      const replaced = nearestOccurrence({
        targetStartsAt: visit.startsAt,
        occurrences: oldGrid,
        timeZone: input.timeZone,
        freq,
        claimed: new Set(
          input.visits
            .filter((row) => row.id !== visit.id)
            .map((row) => instantMs(row.startsAt))
            .filter((ms): ms is number => ms != null),
        ),
      });
      const replacedMs = replaced ? instantMs(replaced) : null;
      if (replacedMs != null) oldSkipMs.add(replacedMs);
    }
  }

  const seen = new Set<number>();
  for (const rewrite of rewrites) {
    const ms = instantMs(rewrite.startsAt);
    if (ms == null) return { ok: false, error: 'That visit time is not valid.' };
    if (seen.has(ms)) {
      return { ok: false, error: 'Two visits in this series would land on the same time.' };
    }
    seen.add(ms);
  }

  const claimed = new Set<number>(seen);
  const newSkips: string[] = [];
  const claimSkip = (target: string, always: boolean) => {
    const slot = nearestOccurrence({
      targetStartsAt: target,
      occurrences: newGrid,
      timeZone: input.timeZone,
      freq,
      claimed,
    });
    if (!slot) return;
    const slotMs = instantMs(slot);
    const targetMs = instantMs(target);
    if (slotMs == null || targetMs == null) return;
    if (!always && slotMs === targetMs) return;
    newSkips.push(new Date(slotMs).toISOString());
    claimed.add(slotMs);
  };

  for (const rewrite of rewrites) claimSkip(rewrite.startsAt, false);
  for (const visit of protectedFuture) {
    const shifted = shiftWindow({
      visitStartsAt: visit.startsAt,
      splitStartsAt: input.splitStartsAt,
      editedStartsAt: input.editedStartsAt,
      durationMinutes,
      timeZone: input.timeZone,
      rruleDefinition: input.rruleDefinition,
    });
    claimSkip(shifted?.startsAt ?? visit.startsAt, true);
  }

  const deactivateOldSeries = anchorMs >= splitMs;
  return {
    ok: true,
    oldRrule: endSeriesBefore(input.rruleDefinition, input.splitStartsAt),
    deactivateOldSeries,
    newRrule,
    newAnchorStartsAt: new Date(editedStartMs).toISOString(),
    newDurationMinutes: durationMinutes,
    rewrites,
    kept,
    oldSkips: [...oldSkipMs].sort((a, b) => a - b).map((ms) => new Date(ms).toISOString()),
    newSkips,
  };
}
