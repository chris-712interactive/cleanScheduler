import { describe, expect, it } from 'vitest';
import { seriesOccurrenceStarts } from '@/lib/schedule/recurringSeriesSplit';
import {
  SERIES_PREVIEW_DAYS,
  previewSeriesVisits,
  seriesOccurrencesInWindow,
  workspaceSeriesWindow,
} from '@/lib/schedule/seriesVisitPreview';
import {
  findSeriesSlotConflict,
  seriesSlotConflictMessage,
} from '@/lib/schedule/seriesSlotConflict';

const TZ = 'America/New_York';
const NOW = new Date('2026-06-01T15:00:00.000Z');

describe('previewSeriesVisits', () => {
  it('lists the next 60 days on the workspace clock with the materializer expansion', () => {
    const anchor = '2026-06-01T22:00:00.000Z';
    const rrule = 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1';
    const { from, until } = workspaceSeriesWindow(NOW, TZ, SERIES_PREVIEW_DAYS);
    const expanded = seriesOccurrenceStarts({
      rruleDefinition: rrule,
      anchorStartsAt: anchor,
      from,
      until,
      timeZone: TZ,
    });
    const preview = previewSeriesVisits({
      rruleDefinition: rrule,
      anchorStartsAt: anchor,
      durationMinutes: 60,
      timeZone: TZ,
      cleanerName: 'Drew Cleaner',
      now: NOW,
    });

    expect(until.getTime() - from.getTime()).toBe(SERIES_PREVIEW_DAYS * 86_400_000);
    expect(preview.map((row) => row.startsAt)).toEqual(
      expanded.filter((iso) => {
        const ms = new Date(iso).getTime();
        return ms >= from.getTime() && ms < until.getTime();
      }),
    );
    expect(preview.length).toBeGreaterThan(4);
    expect(preview[0]?.dateLabel).toContain('2026');
    expect(preview[0]?.timeLabel).toContain('6:00 PM');
    expect(preview[0]?.cleanerName).toBe('Drew Cleaner');
    expect(preview.every((row) => row.cleanerName === 'Drew Cleaner')).toBe(true);
  });

  it('drops a skipped occurrence and labels a missing cleaner as unassigned', () => {
    const occurrences = seriesOccurrencesInWindow({
      rruleDefinition: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
      anchorStartsAt: '2026-06-01T22:00:00.000Z',
      durationMinutes: 90,
      timeZone: TZ,
      now: NOW,
      skipStartsAt: ['2026-06-01T22:00:00.000Z'],
    });
    expect(occurrences.some((row) => row.startsAt === '2026-06-01T22:00:00.000Z')).toBe(false);
    const labeled = previewSeriesVisits({
      rruleDefinition: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
      anchorStartsAt: '2026-06-08T22:00:00.000Z',
      durationMinutes: 90,
      timeZone: TZ,
      cleanerName: '  ',
      now: NOW,
    });
    expect(labeled[0]?.cleanerName).toBe('Unassigned');
    expect(labeled[0]?.timeLabel).toContain('7:30 PM');
  });
});

describe('findSeriesSlotConflict', () => {
  const weekly = {
    id: 'weekly',
    title: 'Weekly QA clean',
    rruleDefinition: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
    anchorStartsAt: '2026-06-01T22:00:00.000Z',
    durationMinutes: 60,
    horizonDays: 60,
  };

  it('names the series whose visit occupies the same slot', () => {
    const conflict = findSeriesSlotConflict({
      candidate: {
        id: 'new',
        title: 'Second Monday',
        rruleDefinition: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
        anchorStartsAt: '2026-06-01T22:30:00.000Z',
        durationMinutes: 60,
        horizonDays: 60,
      },
      others: [weekly],
      timeZone: TZ,
      now: NOW,
    });
    expect(conflict).toEqual({ ruleId: 'weekly', title: 'Weekly QA clean' });
    expect(seriesSlotConflictMessage(conflict?.title ?? '')).toContain('Weekly QA clean');
  });

  it('allows a later start that only touches the previous end', () => {
    const conflict = findSeriesSlotConflict({
      candidate: {
        id: 'later',
        title: 'After',
        rruleDefinition: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
        anchorStartsAt: '2026-06-01T23:00:00.000Z',
        durationMinutes: 60,
      },
      others: [weekly],
      timeZone: TZ,
      now: NOW,
    });
    expect(conflict).toBeNull();
  });

  it('ignores a skipped occurrence and the series being edited', () => {
    const conflict = findSeriesSlotConflict({
      candidate: weekly,
      others: [
        weekly,
        {
          ...weekly,
          id: 'other',
          title: 'Skipped Monday',
          skipStartsAt: seriesOccurrencesInWindow({
            rruleDefinition: weekly.rruleDefinition,
            anchorStartsAt: weekly.anchorStartsAt,
            durationMinutes: weekly.durationMinutes,
            timeZone: TZ,
            now: NOW,
          }).map((row) => row.startsAt),
        },
      ],
      timeZone: TZ,
      now: NOW,
    });
    expect(conflict).toBeNull();
  });
});
