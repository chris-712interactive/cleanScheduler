import { describe, expect, it } from 'vitest';
import {
  driveGapKey,
  driveGapLabel,
  gapsBetweenBookedVisits,
  selectDayBookVisits,
  type DayBookVisitInput,
} from '@/lib/schedule/dayBookGaps';

const visits: DayBookVisitInput[] = [
  {
    id: 'later',
    label: 'Later',
    startsAt: '2026-12-04T18:00:00.000Z',
    endsAt: '2026-12-04T19:00:00.000Z',
    status: 'scheduled',
    assigneeUserIds: ['crew-a'],
  },
  {
    id: 'early',
    label: 'Early',
    startsAt: '2026-12-04T13:00:00.000Z',
    endsAt: '2026-12-04T14:00:00.000Z',
    status: 'scheduled',
    assigneeUserIds: ['crew-a'],
  },
  {
    id: 'other-crew',
    label: 'Other crew',
    startsAt: '2026-12-04T15:00:00.000Z',
    endsAt: '2026-12-04T16:00:00.000Z',
    status: 'scheduled',
    assigneeUserIds: ['crew-b'],
  },
  {
    id: 'canceled',
    label: 'Canceled',
    startsAt: '2026-12-04T12:00:00.000Z',
    endsAt: '2026-12-04T13:00:00.000Z',
    status: 'cancelled',
    assigneeUserIds: ['crew-a'],
  },
  {
    id: 'moving',
    label: 'Moving',
    startsAt: '2026-12-04T16:00:00.000Z',
    endsAt: '2026-12-04T17:00:00.000Z',
    status: 'completed',
    assigneeUserIds: ['crew-a'],
  },
];

describe('day book gaps', () => {
  it('keeps one crew’s booked visits in start order', () => {
    const booked = selectDayBookVisits(visits, {
      crewUserIds: ['crew-a'],
      excludeVisitId: 'moving',
    });
    expect(booked.map((visit) => visit.id)).toEqual(['early', 'later']);
  });

  it('uses a stored drive time and leaves a missing pair unknown', () => {
    const known = new Map<string, number | null>([
      [driveGapKey('early', 'mid'), 12 * 60],
      [driveGapKey('mid', 'later'), null],
    ]);
    const gaps = gapsBetweenBookedVisits(['early', 'mid', 'later'], known);
    expect(gaps).toEqual([
      { fromId: 'early', toId: 'mid', driveSeconds: 720 },
      { fromId: 'mid', toId: 'later', driveSeconds: null },
    ]);
    expect(driveGapLabel(720)).toBe('12 min drive');
    expect(driveGapLabel(0)).toBe('0 min drive');
    expect(driveGapLabel(null)).toBe('Drive time unknown');
  });

  it('does not treat a negative stored value as a drive time', () => {
    const known = new Map<string, number | null>([[driveGapKey('early', 'later'), -5]]);
    expect(gapsBetweenBookedVisits(['early', 'later'], known)[0]?.driveSeconds).toBeNull();
  });
});
