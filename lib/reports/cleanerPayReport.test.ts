import { describe, expect, it } from 'vitest';
import {
  buildCleanerPayLines,
  nextPayPeriodStatus,
  resolveLockedCleanerPay,
  splitWholeCents,
  visitPayDuration,
  type CleanerPayLine,
} from '@/lib/reports/cleanerPayReport';

const start = '2026-06-01T13:00:00.000Z';
const end = '2026-06-01T15:00:00.000Z';

describe('cleaner pay math', () => {
  it('gives leftover cents to the first assignee', () => {
    expect(splitWholeCents(100, 3)).toEqual([34, 33, 33]);
    expect(splitWholeCents(1, 2)).toEqual([1, 0]);

    const lines = buildCleanerPayLines({
      visits: [
        {
          visitId: 'v1',
          startsAt: start,
          endsAt: end,
          checkedInAt: start,
          completedAt: end,
          assigneeUserIds: ['a', 'b', 'c'],
          basisCents: 100,
          tipCents: 100,
        },
      ],
      profiles: [
        {
          userId: 'a',
          payType: 'commission',
          hourlyRateCents: 0,
          flatPerJobCents: 0,
          commissionBps: 10_000,
        },
        {
          userId: 'b',
          payType: 'commission',
          hourlyRateCents: 0,
          flatPerJobCents: 0,
          commissionBps: 10_000,
        },
        {
          userId: 'c',
          payType: 'commission',
          hourlyRateCents: 0,
          flatPerJobCents: 0,
          commissionBps: 10_000,
        },
      ],
    });

    const byId = new Map(lines.map((line) => [line.userId, line]));
    expect(byId.get('a')?.tipCents).toBe(34);
    expect(byId.get('b')?.tipCents).toBe(33);
    expect(byId.get('c')?.tipCents).toBe(33);
    expect(byId.get('a')?.commissionCents).toBe(34);
    expect(byId.get('b')?.commissionCents).toBe(33);
    expect(lines.reduce((sum, line) => sum + line.tipCents, 0)).toBe(100);
  });

  it('uses the scheduled window and marks the row estimated when check-in is missing', () => {
    const duration = visitPayDuration({
      startsAt: start,
      endsAt: end,
      checkedInAt: null,
      completedAt: end,
    });
    expect(duration.estimated).toBe(true);
    expect(duration.milliseconds).toBe(2 * 3_600_000);

    const [line] = buildCleanerPayLines({
      visits: [
        {
          visitId: 'v1',
          startsAt: start,
          endsAt: end,
          checkedInAt: null,
          completedAt: end,
          assigneeUserIds: ['a'],
          basisCents: 0,
          tipCents: 0,
        },
      ],
      profiles: [
        {
          userId: 'a',
          payType: 'hourly',
          hourlyRateCents: 2000,
          flatPerJobCents: 0,
          commissionBps: 0,
        },
      ],
    });
    expect(line?.estimated).toBe(true);
    expect(line?.hours).toBe(2);
    expect(line?.hourlyCents).toBe(4000);
    expect(line?.totalCents).toBe(4000);
  });

  it('pays actual check-in to completion and keeps an approved snapshot', () => {
    const actualEnd = '2026-06-01T13:30:00.000Z';
    const [line] = buildCleanerPayLines({
      visits: [
        {
          visitId: 'v1',
          startsAt: start,
          endsAt: end,
          checkedInAt: start,
          completedAt: actualEnd,
          assigneeUserIds: ['a'],
          basisCents: 0,
          tipCents: 500,
        },
      ],
      profiles: [
        {
          userId: 'a',
          payType: 'hourly',
          hourlyRateCents: 2000,
          flatPerJobCents: 4000,
          commissionBps: 0,
        },
      ],
      ruleTotals: new Map([['a', { commissionCents: 250, flatCents: 100, tipSplitCents: 50 }]]),
    });
    expect(line?.estimated).toBe(false);
    expect(line?.hours).toBe(0.5);
    expect(line?.hourlyCents).toBe(1000);
    expect(line?.flatCents).toBe(100);
    expect(line?.commissionCents).toBe(250);
    expect(line?.tipCents).toBe(550);
    expect(line?.totalCents).toBe(1900);

    const snapshot: CleanerPayLine[] = [{ ...line!, totalCents: 1900, employeeName: 'Locked' }];
    const changed = buildCleanerPayLines({
      visits: [],
      profiles: [],
      ruleTotals: new Map([['a', { commissionCents: 9999, flatCents: 0, tipSplitCents: 0 }]]),
    });
    const locked = resolveLockedCleanerPay({
      status: 'approved',
      snapshot,
      live: changed,
    });
    expect(locked.locked).toBe(true);
    expect(locked.rows[0]?.totalCents).toBe(1900);
    expect(locked.rows[0]?.employeeName).toBe('Locked');
    expect(nextPayPeriodStatus('approved', 'approve')).toBe('rejected');
    expect(nextPayPeriodStatus('approved', 'mark_paid')).toBe('paid');
    expect(nextPayPeriodStatus('paid', 'mark_paid')).toBe('rejected');
    expect(nextPayPeriodStatus('open', 'mark_paid')).toBe('rejected');
    expect(resolveLockedCleanerPay({ status: 'open', snapshot, live: changed }).locked).toBe(false);
  });
});
