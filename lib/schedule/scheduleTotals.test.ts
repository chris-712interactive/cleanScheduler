import { describe, expect, it, vi } from 'vitest';
import { visitOverlapsCalendarDay } from '@/app/tenant/schedule/scheduleTimelineUtils';
import { formatUsdFromCents } from '@/lib/format/money';

vi.mock('@/lib/datetime/parseTenantDatetimeLocal', async () => {
  const actual = await vi.importActual('@/lib/datetime/parseTenantDatetimeLocal');
  const parsed = actual as {
    parseTenantDatetimeLocalToIso: (raw: string, timeZone?: string) => string | null;
  };
  return {
    ...parsed,
    parseTenantDatetimeLocalToIso: vi.fn(parsed.parseTenantDatetimeLocalToIso),
  };
});
import {
  formatScheduledHours,
  summarizeScheduleDay,
  summarizeScheduleDays,
} from '@/lib/schedule/scheduleTotals';
import { utcWeekDayKeys } from '@/lib/tenant/scheduleDateRange';
import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';

const NY = 'America/New_York';

describe('schedule totals', () => {
  it('sums duration and price for visits that are not canceled', () => {
    const totals = summarizeScheduleDay(
      [
        {
          starts_at: '2026-12-04T13:00:00.000Z',
          ends_at: '2026-12-04T14:30:00.000Z',
          status: 'scheduled',
          expectedAmountCents: 15000,
        },
        {
          starts_at: '2026-12-04T15:00:00.000Z',
          ends_at: '2026-12-04T16:00:00.000Z',
          status: 'completed',
          expectedAmountCents: 8000,
        },
        {
          starts_at: '2026-12-04T17:00:00.000Z',
          ends_at: '2026-12-04T19:00:00.000Z',
          status: 'cancelled',
          expectedAmountCents: 20000,
        },
        {
          starts_at: '2026-12-04T19:00:00.000Z',
          ends_at: '2026-12-04T18:00:00.000Z',
          status: 'scheduled',
          expectedAmountCents: null,
        },
      ],
      '2026-12-04',
      NY,
    );

    expect(totals.visitCount).toBe(3);
    expect(totals.scheduledMinutes).toBe(150);
    expect(totals.expectedRevenueCents).toBe(23000);
    expect(formatScheduledHours(totals.scheduledMinutes)).toBe('2 hr 30 min');
    expect(formatUsdFromCents(totals.expectedRevenueCents)).toBe('$230.00');
  });

  it('keeps a 9 p.m. New York visit on Sunday, including that week total', () => {
    const visit = {
      starts_at: '2026-12-07T02:00:00.000Z',
      ends_at: '2026-12-07T03:00:00.000Z',
      status: 'scheduled',
      expectedAmountCents: 10000,
    };
    const sunday = '2026-12-06';
    const utcMonday = '2026-12-07';
    const week = utcWeekDayKeys(sunday);

    expect(visitOverlapsCalendarDay(visit, sunday, NY)).toBe(true);
    expect(visitOverlapsCalendarDay(visit, utcMonday, NY)).toBe(false);
    expect(week).toContain(sunday);
    expect(week).not.toContain(utcMonday);

    const day = summarizeScheduleDay([visit], sunday, NY);
    expect(day.scheduledMinutes).toBe(60);
    expect(day.expectedRevenueCents).toBe(10000);

    const weekTotals = summarizeScheduleDays([visit], week, NY);
    expect(weekTotals.scheduledMinutes).toBe(60);
    expect(weekTotals.expectedRevenueCents).toBe(10000);
    expect(summarizeScheduleDay([visit], utcMonday, NY)).toEqual({
      visitCount: 0,
      scheduledMinutes: 0,
      expectedRevenueCents: 0,
    });
  });

  it('splits a visit that crosses local midnight and counts its price on the start day', () => {
    const visit = {
      starts_at: '2026-12-09T03:00:00.000Z',
      ends_at: '2026-12-09T07:00:00.000Z',
      status: 'scheduled',
      expectedAmountCents: 8000,
    };
    const tuesday = '2026-12-08';
    const wednesday = '2026-12-09';
    const week = utcWeekDayKeys(tuesday);

    const startDay = summarizeScheduleDay([visit], tuesday, NY);
    const nextDay = summarizeScheduleDay([visit], wednesday, NY);
    const weekTotals = summarizeScheduleDays([visit], week, NY);

    expect(startDay.scheduledMinutes).toBe(120);
    expect(startDay.expectedRevenueCents).toBe(8000);
    expect(nextDay.scheduledMinutes).toBe(120);
    expect(nextDay.expectedRevenueCents).toBe(0);
    expect(startDay.scheduledMinutes + nextDay.scheduledMinutes).toBe(weekTotals.scheduledMinutes);
    expect(weekTotals.expectedRevenueCents).toBe(8000);
    expect(week).toContain(tuesday);
    expect(week).toContain(wednesday);
  });

  it('looks up each local midnight once while totaling a week of visits', () => {
    const week = utcWeekDayKeys('2026-12-06');
    const visits = Array.from({ length: 20 }, (_, index) => ({
      starts_at: new Date(Date.parse('2026-12-06T15:00:00.000Z') + index * 60_000).toISOString(),
      ends_at: new Date(Date.parse('2026-12-06T16:00:00.000Z') + index * 60_000).toISOString(),
      status: 'scheduled' as const,
      expectedAmountCents: 1000,
    }));
    vi.mocked(parseTenantDatetimeLocalToIso).mockClear();
    const totals = summarizeScheduleDays(visits, week, NY);
    expect(totals.scheduledMinutes).toBe(20 * 60);
    expect(vi.mocked(parseTenantDatetimeLocalToIso).mock.calls.length).toBeLessThanOrEqual(8);
  });

  it('treats a blank day as zero hours and zero revenue', () => {
    const totals = summarizeScheduleDay([], '2026-12-04', NY);
    expect(totals).toEqual({ visitCount: 0, scheduledMinutes: 0, expectedRevenueCents: 0 });
    expect(formatScheduledHours(0)).toBe('0 hr');
    expect(formatUsdFromCents(0)).toBe('$0.00');
  });
});
