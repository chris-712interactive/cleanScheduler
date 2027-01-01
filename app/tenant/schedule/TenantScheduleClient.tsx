'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ScheduleVisitVM } from '@/lib/tenant/scheduleVisitTypes';
import { propertyKindFamily, type ServiceDirectorySegment } from '@/lib/tenant/serviceSegment';
import type { ScheduleView } from '@/lib/tenant/scheduleDateRange';
import {
  buildUtcMonthGrid,
  shiftDateKey,
  shiftDateKeyByMonths,
} from '@/lib/tenant/scheduleDateRange';
import {
  calendarDateKeyNow,
  currentTimeLinePct,
  formatVisitTimeRange,
  hourLabels,
  layoutVisitColumns,
  layoutVisitOnCalendarDay,
  resolveTimelineWindow,
  visitOverlapsCalendarDay,
} from './scheduleTimelineUtils';
import { VisitStatusPill } from './VisitStatusPill';
import { ScheduleVisitBlock } from './ScheduleVisitBlock';
import { FieldEmployeeDayJobs } from './FieldEmployeeDayJobs';
import { DayBookPanel } from './DayBookPanel';
import {
  formatScheduledHours,
  summarizeScheduleDay,
  summarizeScheduleDays,
} from '@/lib/schedule/scheduleTotals';
import { formatUsdFromCents } from '@/lib/format/money';
import { readScheduleScroll, writeScheduleScroll } from '@/lib/schedule/scheduleViewMemory';
import { canEditRecurringVisitFromSchedule } from '@/lib/schedule/scheduleRecurringEdit';
import type { SavedCrewOption } from '@/lib/crews/loadSavedCrews';
import { visitMatchesSavedCrew } from '@/lib/crews/savedCrews';
import { ScheduleRecurringVisitEdit } from './ScheduleRecurringVisitEdit';
import {
  PORTAL_INTERACTION_FLOWS,
  endPortalInteraction,
} from '@/lib/performance/portalInteractionPerf';
import styles from './schedule.module.scss';

export type { ScheduleVisitVM } from '@/lib/tenant/scheduleVisitTypes';

type ScheduleVisitsPayload = {
  visits: ScheduleVisitVM[];
  dateKey: string;
  view: ScheduleView;
  weekDayKeys: string[];
};

function buildScheduleQuery(params: {
  date: string;
  view: ScheduleView;
  employee: string;
  location: string;
  crew: string;
}): string {
  const q = new URLSearchParams();
  q.set('date', params.date);
  q.set('view', params.view);
  if (params.employee && params.employee !== 'all') {
    q.set('employee', params.employee);
  }
  if (params.crew && params.crew !== 'all') {
    q.set('crew', params.crew);
  }
  if (params.location && params.location !== 'all') {
    q.set('location', params.location);
  }
  return q.toString();
}

function normalizeLocationFilter(value: string): string {
  const trimmed = value.trim();
  return trimmed && trimmed !== 'all' ? trimmed : 'all';
}

function formatOfficeDateLabel(
  dateKey: string,
  view: ScheduleView,
  weekDayKeys: string[],
  isLocalToday: boolean,
): { primary: string; secondary: string | null } {
  const anchor = new Date(`${dateKey}T12:00:00`);
  if (view === 'month') {
    return {
      primary: anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
      secondary: null,
    };
  }
  if (view === 'week') {
    const weekStartKey = weekDayKeys[0] ?? dateKey;
    const weekEndKey = weekDayKeys[weekDayKeys.length - 1] ?? dateKey;
    const start = new Date(`${weekStartKey}T12:00:00`);
    const end = new Date(`${weekEndKey}T12:00:00`);
    const sameMonth =
      start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
    const primary = sameMonth
      ? `${start.toLocaleDateString(undefined, { month: 'long' })} ${start.getDate()}–${end.getDate()}`
      : `${start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
    return { primary, secondary: String(start.getFullYear()) };
  }
  return {
    primary: isLocalToday ? 'Today' : anchor.toLocaleDateString(undefined, { weekday: 'long' }),
    secondary: anchor.toLocaleDateString(undefined, {
      weekday: isLocalToday ? 'long' : undefined,
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }),
  };
}

export function TenantScheduleClient({
  tenantSlug,
  visits: initialVisits,
  dateKey: initialDateKey,
  view: initialView,
  weekDayKeys: initialWeekDayKeys,
  employeeFilter: initialEmployeeFilter,
  employeeOptions,
  savedCrews = [],
  crewFilter: initialCrewFilter = 'all',
  currentUserId,
  fieldEmployeeMode = false,
  locationFilter: initialLocationFilter = 'all',
  locationOptions = [],
  tenantTimezone,
  distinguishSegments = false,
  canManageVisits = false,
}: {
  tenantSlug: string;
  tenantTimezone: string;
  visits: ScheduleVisitVM[];
  dateKey: string;
  view: ScheduleView;
  weekDayKeys: string[];
  employeeFilter: string;
  employeeOptions: { id: string; label: string }[];
  savedCrews?: SavedCrewOption[];
  crewFilter?: string;
  currentUserId: string;
  fieldEmployeeMode?: boolean;
  locationFilter?: string;
  locationOptions?: { id: string; label: string }[];
  distinguishSegments?: boolean;
  canManageVisits?: boolean;
}) {
  const [visits, setVisits] = useState(initialVisits);
  const [dateKey, setDateKey] = useState(initialDateKey);
  const [view, setView] = useState(initialView);
  const [weekDayKeys, setWeekDayKeys] = useState(initialWeekDayKeys);
  const [employeeFilter, setEmployeeFilter] = useState(initialEmployeeFilter);
  const [crewFilter, setCrewFilter] = useState(initialCrewFilter);
  const [locationFilter, setLocationFilter] = useState(
    normalizeLocationFilter(initialLocationFilter),
  );
  const [segmentFilter, setSegmentFilter] = useState<ServiceDirectorySegment>('all');
  const [isLoading, setIsLoading] = useState(false);
  const [nowLinePct, setNowLinePct] = useState<number | null>(null);
  const [dragVisit, setDragVisit] = useState<{ id: string; crewUserIds: string[] } | null>(null);
  const [dragDate, setDragDate] = useState<string | null>(null);
  const [pinnedBook, setPinnedBook] = useState<{
    dateKey: string;
    crewUserIds: string[];
    excludeVisitId: string;
  } | null>(null);
  const [editingVisit, setEditingVisit] = useState<ScheduleVisitVM | null>(null);
  const fetchSeq = useRef(0);
  const restoredScroll = useRef(false);

  useEffect(() => {
    setVisits(initialVisits);
    setDateKey(initialDateKey);
    setView(initialView);
    setWeekDayKeys(initialWeekDayKeys);
    setEmployeeFilter(initialEmployeeFilter);
    setLocationFilter(normalizeLocationFilter(initialLocationFilter));
  }, [
    initialVisits,
    initialDateKey,
    initialView,
    initialWeekDayKeys,
    initialEmployeeFilter,
    initialLocationFilter,
  ]);

  useEffect(() => {
    setEditingVisit((current) => {
      if (!current) return current;
      const next = visits.find((visit) => visit.id === current.id);
      if (!next) return current;
      if (
        next.starts_at === current.starts_at &&
        next.ends_at === current.ends_at &&
        next.recurringRuleId === current.recurringRuleId
      ) {
        return current;
      }
      return next;
    });
  }, [visits]);

  useEffect(() => {
    endPortalInteraction(PORTAL_INTERACTION_FLOWS.navSchedule, {
      ready: true,
      dateKey: initialDateKey,
      view: initialView,
    });
  }, [initialDateKey, initialView]);

  const closeRecurringEdit = useCallback(() => setEditingVisit(null), []);

  const fetchVisits = useCallback(
    async (params: { date: string; view: ScheduleView; location: string }) => {
      const seq = ++fetchSeq.current;
      setIsLoading(true);
      try {
        const q = new URLSearchParams();
        q.set('date', params.date);
        q.set('view', params.view);
        if (params.location && params.location !== 'all') {
          q.set('location', params.location);
        }
        const res = await fetch(`/api/tenant/schedule/visits?${q.toString()}`);
        if (!res.ok) return;
        const data = (await res.json()) as ScheduleVisitsPayload;
        if (seq !== fetchSeq.current) return;
        setVisits(data.visits);
        setDateKey(data.dateKey);
        setView(data.view);
        setWeekDayKeys(data.weekDayKeys);
      } finally {
        if (seq === fetchSeq.current) {
          setIsLoading(false);
        }
      }
    },
    [],
  );

  const push = useCallback(
    (next: {
      date?: string;
      view?: ScheduleView;
      employee?: string;
      location?: string;
      crew?: string;
    }) => {
      const nextDate = next.date ?? dateKey;
      const nextView = next.view ?? view;
      const nextEmployee = next.employee ?? employeeFilter;
      const nextCrew = next.crew ?? crewFilter;
      const nextLocation =
        next.location !== undefined ? normalizeLocationFilter(next.location) : locationFilter;

      if (next.employee !== undefined) {
        setEmployeeFilter(nextEmployee);
      }

      if (next.crew !== undefined) {
        setCrewFilter(nextCrew);
      }

      if (next.location !== undefined) {
        setLocationFilter(nextLocation);
      }

      const needsVisitFetch =
        next.date !== undefined || next.view !== undefined || next.location !== undefined;

      const browserQuery = buildScheduleQuery({
        date: nextDate,
        view: nextView,
        employee: nextEmployee,
        crew: nextCrew,
        location: nextLocation,
      });
      window.history.pushState(null, '', `/schedule?${browserQuery}`);

      if (needsVisitFetch) {
        void fetchVisits({
          date: nextDate,
          view: nextView,
          location: nextLocation,
        });
      }
    },
    [dateKey, view, employeeFilter, crewFilter, locationFilter, fetchVisits],
  );

  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const nextDate = params.get('date') ?? dateKey;
      const nextView = (params.get('view') ?? view) as ScheduleView;
      const nextEmployee = params.get('employee') ?? 'all';
      const nextCrew = params.get('crew') ?? 'all';
      const nextLocation = normalizeLocationFilter(params.get('location') ?? locationFilter);
      setEmployeeFilter(nextEmployee);
      setCrewFilter(nextCrew);
      setLocationFilter(nextLocation);
      void fetchVisits({
        date: nextDate,
        view: nextView,
        location: nextLocation,
      });
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [dateKey, view, locationFilter, fetchVisits]);

  const filteredVisits = useMemo(() => {
    const byEmployee =
      employeeFilter === 'all'
        ? visits
        : visits.filter((visit) => {
            const targetUserId = employeeFilter === 'me' ? currentUserId : employeeFilter;
            return Boolean(targetUserId) && visit.assigneeUserIds.includes(targetUserId);
          });
    const byCrew = (() => {
      if (crewFilter === 'all') return byEmployee;
      const crew = savedCrews.find((item) => item.id === crewFilter);
      if (!crew) return byEmployee;
      return byEmployee.filter((visit) =>
        visitMatchesSavedCrew(visit.assigneeUserIds, crew.memberUserIds),
      );
    })();
    if (!distinguishSegments || segmentFilter === 'all') return byCrew;
    return byCrew.filter((visit) => {
      if (!visit.propertyKind) return false;
      return propertyKindFamily(visit.propertyKind) === segmentFilter;
    });
  }, [
    visits,
    employeeFilter,
    crewFilter,
    savedCrews,
    currentUserId,
    distinguishSegments,
    segmentFilter,
  ]);

  const todayKey = calendarDateKeyNow(tenantTimezone);
  const isLocalToday = dateKey === todayKey;
  const weekBoardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (view !== 'week') return;
    const board = weekBoardRef.current;
    const todayColumn = board?.querySelector<HTMLElement>('[data-today="true"]');
    todayColumn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [view, todayKey, weekDayKeys]);
  const showingFieldJobs = fieldEmployeeMode && view === 'today';
  const showingFieldCalendar = fieldEmployeeMode && view !== 'today';

  const officeDate = useMemo(
    () => formatOfficeDateLabel(dateKey, view, weekDayKeys, isLocalToday),
    [dateKey, view, weekDayKeys, isLocalToday],
  );

  const fieldNav = useMemo(() => {
    const anchor = new Date(`${dateKey}T12:00:00`);
    if (view === 'month') {
      return {
        kicker: '',
        date: anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
      };
    }
    const weekStartKey = weekDayKeys[0];
    const weekEndKey = weekDayKeys[weekDayKeys.length - 1];
    if (view === 'week' && weekStartKey && weekEndKey) {
      const start = new Date(`${weekStartKey}T12:00:00`);
      const end = new Date(`${weekEndKey}T12:00:00`);
      const startMonth = start.toLocaleDateString(undefined, { month: 'short' });
      const endMonth = end.toLocaleDateString(undefined, { month: 'short' });
      const date =
        startMonth === endMonth
          ? `${startMonth} ${start.getDate()} – ${end.getDate()}`
          : `${startMonth} ${start.getDate()} – ${endMonth} ${end.getDate()}`;
      return { kicker: 'Week', date };
    }
    const weekday = anchor.toLocaleDateString(undefined, { weekday: 'long' });
    const monthDay = anchor.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
    if (isLocalToday) {
      return { kicker: 'Today', date: `${weekday}, ${monthDay}` };
    }
    return { kicker: weekday, date: monthDay };
  }, [dateKey, isLocalToday, view, weekDayKeys]);

  const scheduleHref = `/schedule?${buildScheduleQuery({
    date: dateKey,
    view,
    employee: employeeFilter,
    crew: crewFilter,
    location: locationFilter,
  })}`;

  const rememberSchedulePlace = useCallback(() => {
    writeScheduleScroll(window.sessionStorage, scheduleHref, window.scrollY);
  }, [scheduleHref]);

  const refreshSchedule = useCallback(() => {
    void fetchVisits({ date: dateKey, view, location: locationFilter });
  }, [dateKey, fetchVisits, locationFilter, view]);

  const openRecurringEdit = useCallback((visit: ScheduleVisitVM) => {
    setEditingVisit(visit);
  }, []);

  const showRecurringEdit = useCallback(
    (visit: ScheduleVisitVM) =>
      canEditRecurringVisitFromSchedule({
        canManage: canManageVisits,
        status: visit.status,
        checkedInAt: visit.checkedInAt,
        recurringRuleId: visit.recurringRuleId,
      }),
    [canManageVisits],
  );

  useEffect(() => {
    if (restoredScroll.current) return;
    const y = readScheduleScroll(window.sessionStorage, scheduleHref);
    if (y == null) {
      restoredScroll.current = true;
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      restoredScroll.current = true;
      window.scrollTo(0, y);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scheduleHref]);

  const beginVisitDrag = (visit: ScheduleVisitVM) => (event: DragEvent<HTMLAnchorElement>) => {
    event.dataTransfer.setData('text/plain', visit.id);
    event.dataTransfer.effectAllowed = 'move';
    setDragVisit({ id: visit.id, crewUserIds: visit.assigneeUserIds });
    setDragDate(null);
    setPinnedBook(null);
  };

  const allowVisitDrop = (targetDate: string) => (event: DragEvent<HTMLElement>) => {
    if (!dragVisit) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDragDate(targetDate);
  };

  const dropVisit = (targetDate: string) => (event: DragEvent<HTMLElement>) => {
    if (!dragVisit) return;
    event.preventDefault();
    setPinnedBook({
      dateKey: targetDate,
      crewUserIds: dragVisit.crewUserIds,
      excludeVisitId: dragVisit.id,
    });
    setDragDate(null);
    setDragVisit(null);
  };

  const dayVisits = useMemo(
    () =>
      filteredVisits
        .filter((v) => visitOverlapsCalendarDay(v, dateKey, tenantTimezone))
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
    [filteredVisits, dateKey, tenantTimezone],
  );

  const dayTotals = useMemo(
    () => summarizeScheduleDay(filteredVisits, dateKey, tenantTimezone),
    [filteredVisits, dateKey, tenantTimezone],
  );
  const weekTotals = useMemo(
    () => summarizeScheduleDays(filteredVisits, weekDayKeys, tenantTimezone),
    [filteredVisits, weekDayKeys, tenantTimezone],
  );

  const visitColumns = useMemo(() => layoutVisitColumns(dayVisits), [dayVisits]);

  const timelineWindow = useMemo(
    () => resolveTimelineWindow(dateKey, dayVisits, tenantTimezone),
    [dateKey, dayVisits, tenantTimezone],
  );

  const hours = useMemo(() => hourLabels(timelineWindow), [timelineWindow]);
  const monthCells = useMemo(() => buildUtcMonthGrid(dateKey), [dateKey]);

  useEffect(() => {
    const updateNowLine = () => {
      setNowLinePct(currentTimeLinePct(dateKey, tenantTimezone, timelineWindow));
    };

    updateNowLine();
    const id = window.setInterval(updateNowLine, 60_000);
    return () => window.clearInterval(id);
  }, [dateKey, tenantTimezone, timelineWindow]);

  const goPrev = () => {
    if (view === 'month') push({ date: shiftDateKeyByMonths(dateKey, -1) });
    else if (view === 'week') push({ date: shiftDateKey(dateKey, -7) });
    else push({ date: shiftDateKey(dateKey, -1) });
  };

  const goNext = () => {
    if (view === 'month') push({ date: shiftDateKeyByMonths(dateKey, 1) });
    else if (view === 'week') push({ date: shiftDateKey(dateKey, 7) });
    else push({ date: shiftDateKey(dateKey, 1) });
  };

  const prevLabel =
    view === 'month' ? 'Previous month' : view === 'week' ? 'Previous week' : 'Previous day';
  const nextLabel = view === 'month' ? 'Next month' : view === 'week' ? 'Next week' : 'Next day';

  return (
    <div
      className={[styles.scheduleShell, isLoading ? styles.scheduleShellLoading : '']
        .filter(Boolean)
        .join(' ')}
      aria-busy={isLoading}
    >
      {fieldEmployeeMode ? (
        <div className={styles.fieldDayNav}>
          <div className={styles.fieldDayNavRow}>
            <button
              type="button"
              className={styles.iconNavBtn}
              aria-label={prevLabel}
              onClick={goPrev}
              disabled={isLoading}
            >
              <ChevronLeft size={22} aria-hidden="true" />
            </button>
            <div className={styles.fieldDayNavLabel} aria-live="polite">
              {fieldNav.kicker ? (
                <p className={styles.fieldDayNavKicker}>{fieldNav.kicker}</p>
              ) : null}
              <p className={styles.fieldDayNavDate}>{fieldNav.date}</p>
              {!isLocalToday && view === 'today' ? (
                <button
                  type="button"
                  className={styles.todayLink}
                  onClick={() => push({ date: todayKey, view: 'today' })}
                  disabled={isLoading}
                >
                  Back to today
                </button>
              ) : null}
            </div>
            <button
              type="button"
              className={styles.iconNavBtn}
              aria-label={nextLabel}
              onClick={goNext}
              disabled={isLoading}
            >
              <ChevronRight size={22} aria-hidden="true" />
            </button>
          </div>
          {view === 'today' ? (
            <button
              type="button"
              className={styles.fieldCalendarLink}
              onClick={() => push({ view: 'week' })}
              disabled={isLoading}
            >
              Calendar
            </button>
          ) : (
            <div className={styles.fieldViewSwitch} role="group" aria-label="Calendar range">
              <button
                type="button"
                className={styles.fieldViewSwitchBtn}
                onClick={() => push({ view: 'today' })}
                disabled={isLoading}
              >
                Jobs
              </button>
              <button
                type="button"
                className={
                  view === 'week' ? styles.fieldViewSwitchBtnActive : styles.fieldViewSwitchBtn
                }
                onClick={() => push({ view: 'week' })}
                disabled={isLoading}
              >
                Week
              </button>
              <button
                type="button"
                className={
                  view === 'month' ? styles.fieldViewSwitchBtnActive : styles.fieldViewSwitchBtn
                }
                onClick={() => push({ view: 'month' })}
                disabled={isLoading}
              >
                Month
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className={styles.scheduleControlBar}>
          <div className={styles.scheduleDateNav}>
            <button
              type="button"
              className={styles.iconNavBtn}
              aria-label={prevLabel}
              onClick={goPrev}
              disabled={isLoading}
            >
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
            <div className={styles.scheduleDateCenter} aria-live="polite">
              <span className={styles.scheduleDateLabel}>
                <span className={styles.scheduleDatePrimary}>{officeDate.primary}</span>
                {officeDate.secondary ? (
                  <span className={styles.scheduleDateSecondary}>{officeDate.secondary}</span>
                ) : null}
              </span>
              {!isLocalToday ? (
                <button
                  type="button"
                  className={styles.todayLink}
                  onClick={() => push({ date: todayKey })}
                  disabled={isLoading}
                >
                  Jump to today
                </button>
              ) : null}
            </div>
            <button
              type="button"
              className={styles.iconNavBtn}
              aria-label={nextLabel}
              onClick={goNext}
              disabled={isLoading}
            >
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          </div>

          <div className={styles.viewToggle} role="group" aria-label="Calendar view">
            {(['day', 'week', 'month'] as const).map((v) => (
              <button
                key={v}
                type="button"
                className={view === v ? styles.viewToggleBtnActive : styles.viewToggleBtn}
                onClick={() => push({ view: v })}
                disabled={isLoading}
              >
                {v === 'day' ? 'Day' : v === 'week' ? 'Week' : 'Month'}
              </button>
            ))}
          </div>
        </div>
      )}

      {!fieldEmployeeMode ? (
        <div className={styles.scheduleFilters}>
          {locationOptions.length > 0 ? (
            <label className={styles.scheduleFilterField}>
              <span className={styles.scheduleFilterLabel}>Location</span>
              <select
                className={styles.filterSelect}
                aria-label="Location filter"
                value={locationFilter}
                onChange={(event) => push({ location: event.target.value })}
                disabled={isLoading}
              >
                <option value="all">All locations</option>
                {locationOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {distinguishSegments ? (
            <label className={styles.scheduleFilterField}>
              <span className={styles.scheduleFilterLabel}>Service line</span>
              <select
                className={styles.filterSelect}
                aria-label="Service line filter"
                value={segmentFilter}
                onChange={(event) =>
                  setSegmentFilter(event.target.value as ServiceDirectorySegment)
                }
                disabled={isLoading}
              >
                <option value="all">Residential and commercial</option>
                <option value="residential">Residential</option>
                <option value="commercial">Commercial</option>
              </select>
            </label>
          ) : null}
          <label className={styles.scheduleFilterField}>
            <span className={styles.scheduleFilterLabel}>Crew member</span>
            <select
              className={styles.filterSelect}
              aria-label="Employee filter"
              value={employeeFilter}
              onChange={(event) => push({ employee: event.target.value })}
              disabled={isLoading}
            >
              <option value="all">All crew</option>
              <option value="me">My jobs</option>
              {employeeOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {savedCrews.length > 0 ? (
            <label className={styles.scheduleFilterField}>
              <span className={styles.scheduleFilterLabel}>Saved crew</span>
              <select
                className={styles.filterSelect}
                aria-label="Saved crew"
                value={savedCrews.some((crew) => crew.id === crewFilter) ? crewFilter : 'all'}
                onChange={(event) => push({ crew: event.target.value })}
                disabled={isLoading}
              >
                <option value="all">All crews</option>
                {savedCrews.map((crew) => (
                  <option key={crew.id} value={crew.id}>
                    {crew.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}

      {!fieldEmployeeMode ? (
        <div className={styles.scheduleTotals} role="region" aria-label="Schedule totals">
          <p>
            <span className={styles.scheduleTotalsLabel}>This day</span>
            <span>{formatScheduledHours(dayTotals.scheduledMinutes)} scheduled</span>
            <span>{formatUsdFromCents(dayTotals.expectedRevenueCents)} expected</span>
          </p>
          {view === 'day' || view === 'today' ? null : (
            <p>
              <span className={styles.scheduleTotalsLabel}>This week</span>
              <span>{formatScheduledHours(weekTotals.scheduledMinutes)} scheduled</span>
              <span>{formatUsdFromCents(weekTotals.expectedRevenueCents)} expected</span>
            </p>
          )}
        </div>
      ) : null}

      {!fieldEmployeeMode && (dragDate || pinnedBook) ? (
        <DayBookPanel
          dateKey={dragDate ?? pinnedBook?.dateKey ?? null}
          crewUserIds={dragVisit?.crewUserIds ?? pinnedBook?.crewUserIds ?? []}
          excludeVisitId={dragVisit?.id ?? pinnedBook?.excludeVisitId ?? null}
        />
      ) : null}

      {showingFieldJobs ? (
        <FieldEmployeeDayJobs
          visits={dayVisits}
          isLocalToday={isLocalToday}
          tenantTimezone={tenantTimezone}
        />
      ) : null}

      {view === 'day' && !showingFieldJobs ? (
        <div
          className={styles.dayBoard}
          onDragOver={fieldEmployeeMode ? undefined : allowVisitDrop(dateKey)}
          onDrop={fieldEmployeeMode ? undefined : dropVisit(dateKey)}
          style={{
            minHeight: `${Math.max(480, hours.length * 56)}px`,
            ['--timeline-hours' as string]: hours.length,
          }}
        >
          <div className={styles.hourRail}>
            {hours.map((h) => (
              <div key={h.hour} className={styles.hourTick}>
                {h.label}
              </div>
            ))}
          </div>
          <div className={styles.timelineTrack}>
            {hours.map((h) => (
              <div key={h.hour} className={styles.hourLine} />
            ))}
            {nowLinePct !== null ? (
              <div className={styles.nowLine} style={{ top: `${nowLinePct}%` }} aria-hidden="true">
                <span className={styles.nowDot} />
              </div>
            ) : null}
            {dayVisits.map((v) => {
              const { topPct, heightPct, visible } = layoutVisitOnCalendarDay(
                v,
                dateKey,
                tenantTimezone,
                timelineWindow,
              );
              if (!visible) return null;
              const placement = visitColumns.get(v.id) ?? { column: 0, columnCount: 1 };
              return (
                <ScheduleVisitBlock
                  key={v.id}
                  visit={v}
                  tenantTimezone={tenantTimezone}
                  topPct={topPct}
                  heightPct={heightPct}
                  column={placement.column}
                  columnCount={placement.columnCount}
                  distinguishSegments={distinguishSegments}
                  returnTo={scheduleHref}
                  draggable={!fieldEmployeeMode && v.status === 'scheduled'}
                  onDragStart={beginVisitDrag(v)}
                  onDragEnd={() => setDragDate(null)}
                  onOpen={rememberSchedulePlace}
                  onEdit={showRecurringEdit(v) ? () => openRecurringEdit(v) : undefined}
                />
              );
            })}
          </div>
        </div>
      ) : null}

      {view === 'week' && showingFieldCalendar ? (
        <div className={styles.weekBoard} ref={weekBoardRef}>
          {weekDayKeys.map((k) => {
            const dayVisitsWeek = filteredVisits
              .filter((v) => visitOverlapsCalendarDay(v, k, tenantTimezone))
              .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
            const label = new Date(`${k}T12:00:00.000Z`).toLocaleDateString(undefined, {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
            });
            return (
              <div
                key={k}
                className={styles.weekColumn}
                data-today={k === todayKey ? 'true' : undefined}
                onDragOver={fieldEmployeeMode ? undefined : allowVisitDrop(k)}
                onDrop={fieldEmployeeMode ? undefined : dropVisit(k)}
              >
                <div className={styles.weekColumnHead}>{label}</div>
                <ul className={styles.weekList}>
                  {dayVisitsWeek.length === 0 ? (
                    <li className={styles.weekEmpty}>—</li>
                  ) : (
                    dayVisitsWeek.map((v) => (
                      <li
                        key={v.id}
                        className={showRecurringEdit(v) ? styles.weekItemWithEdit : undefined}
                      >
                        <Link
                          href={`/schedule/${v.id}?return=${encodeURIComponent(scheduleHref)}`}
                          className={styles.weekItem}
                          draggable={!fieldEmployeeMode && v.status === 'scheduled'}
                          onDragStart={beginVisitDrag(v)}
                          onDragEnd={() => setDragDate(null)}
                          onClick={rememberSchedulePlace}
                        >
                          <span className={styles.weekItemTop}>
                            <span className={styles.weekItemTitle}>{v.customerName}</span>
                            <VisitStatusPill status={v.status} checkedInAt={v.checkedInAt} />
                          </span>
                          <span className={styles.weekItemMeta}>
                            {formatVisitTimeRange(v.starts_at, v.ends_at, tenantTimezone)}
                          </span>
                        </Link>
                        {showRecurringEdit(v) ? (
                          <button
                            type="button"
                            className={styles.weekItemEdit}
                            aria-label="Edit repeating visit"
                            onClick={() => openRecurringEdit(v)}
                          >
                            Edit
                          </button>
                        ) : null}
                      </li>
                    ))
                  )}
                </ul>
              </div>
            );
          })}
        </div>
      ) : null}

      {view === 'week' && !fieldEmployeeMode ? (
        <div className={styles.weekBoard} ref={weekBoardRef}>
          {weekDayKeys.map((k) => {
            const dayVisitsWeek = filteredVisits
              .filter((v) => visitOverlapsCalendarDay(v, k, tenantTimezone))
              .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
            const label = new Date(`${k}T12:00:00.000Z`).toLocaleDateString(undefined, {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
            });
            return (
              <div
                key={k}
                className={styles.weekColumn}
                data-today={k === todayKey ? 'true' : undefined}
                onDragOver={fieldEmployeeMode ? undefined : allowVisitDrop(k)}
                onDrop={fieldEmployeeMode ? undefined : dropVisit(k)}
              >
                <div className={styles.weekColumnHead}>{label}</div>
                <ul className={styles.weekList}>
                  {dayVisitsWeek.length === 0 ? (
                    <li className={styles.weekEmpty}>—</li>
                  ) : (
                    dayVisitsWeek.map((v) => (
                      <li
                        key={v.id}
                        className={showRecurringEdit(v) ? styles.weekItemWithEdit : undefined}
                      >
                        <Link
                          href={`/schedule/${v.id}?return=${encodeURIComponent(scheduleHref)}`}
                          className={styles.weekItem}
                          draggable={!fieldEmployeeMode && v.status === 'scheduled'}
                          onDragStart={beginVisitDrag(v)}
                          onDragEnd={() => setDragDate(null)}
                          onClick={rememberSchedulePlace}
                        >
                          <span className={styles.weekItemTop}>
                            <span className={styles.weekItemTitle}>{v.customerName}</span>
                            <VisitStatusPill status={v.status} checkedInAt={v.checkedInAt} />
                          </span>
                          <span className={styles.weekItemMeta}>
                            {formatVisitTimeRange(v.starts_at, v.ends_at, tenantTimezone)}
                          </span>
                        </Link>
                        {showRecurringEdit(v) ? (
                          <button
                            type="button"
                            className={styles.weekItemEdit}
                            aria-label="Edit repeating visit"
                            onClick={() => openRecurringEdit(v)}
                          >
                            Edit
                          </button>
                        ) : null}
                      </li>
                    ))
                  )}
                </ul>
              </div>
            );
          })}
        </div>
      ) : null}

      {view === 'month' ? (
        <div className={styles.monthBoard}>
          <div className={styles.monthWeekdayRow}>
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className={styles.monthWeekday}>
                {d}
              </div>
            ))}
          </div>
          <div className={styles.monthGrid}>
            {monthCells.map((cell) => {
              const n = filteredVisits.filter((v) =>
                visitOverlapsCalendarDay(v, cell.key, tenantTimezone),
              ).length;
              const inView = cell.key === dateKey;
              return (
                <button
                  key={cell.key}
                  type="button"
                  className={[
                    styles.monthCell,
                    !cell.inMonth ? styles.monthCellMuted : '',
                    inView ? styles.monthCellActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() =>
                    push({
                      date: cell.key,
                      view: fieldEmployeeMode ? 'today' : 'day',
                    })
                  }
                  disabled={isLoading}
                >
                  <span className={styles.monthCellDay}>{cell.day}</span>
                  {n > 0 ? (
                    <span className={styles.monthCellDots}>{n > 3 ? '···' : '●'.repeat(n)}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {view === 'day' && !showingFieldJobs && dayVisits.length === 0 ? (
        <p className={styles.emptyBoard}>
          No appointments on this day. Use New appointment to add one.
        </p>
      ) : null}

      {editingVisit ? (
        <ScheduleRecurringVisitEdit
          visit={editingVisit}
          tenantSlug={tenantSlug}
          tenantTimezone={tenantTimezone}
          employeeOptions={employeeOptions}
          savedCrews={savedCrews}
          onClose={closeRecurringEdit}
          onSaved={refreshSchedule}
        />
      ) : null}
    </div>
  );
}
