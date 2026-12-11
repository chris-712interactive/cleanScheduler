import { describe, expect, it } from 'vitest';
import { assertFeatureEnabled, EntitlementGateError } from '@/lib/billing/entitlements';
import { isReportEnabled } from '@/lib/reports/reportCatalog';
import {
  buildCleanerPayLines,
  nextPayPeriodStatus,
  orderAssigneeIds,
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

  it('pays the scheduled window as estimated when check-in and completion are the same instant', () => {
    const duration = visitPayDuration({
      startsAt: start,
      endsAt: end,
      checkedInAt: start,
      completedAt: start,
    });
    expect(duration.estimated).toBe(true);
    expect(duration.milliseconds).toBe(2 * 3_600_000);

    const [line] = buildCleanerPayLines({
      visits: [
        {
          visitId: 'v1',
          startsAt: start,
          endsAt: end,
          checkedInAt: start,
          completedAt: start,
          assigneeUserIds: ['a'],
          basisCents: 0,
          tipCents: 0,
        },
      ],
      profiles: [
        {
          userId: 'a',
          payType: 'hourly',
          hourlyRateCents: 2500,
          flatPerJobCents: 0,
          commissionBps: 0,
        },
      ],
    });
    expect(line?.estimated).toBe(true);
    expect(line?.hours).toBe(2);
    expect(line?.hourlyCents).toBe(5000);
  });

  it('matches hand-computed hourly, per-job, and leftover splits', () => {
    expect(
      orderAssigneeIds([
        { userId: 'b', createdAt: '2026-06-01T00:00:01.000Z' },
        { userId: 'a', createdAt: '2026-06-01T00:00:01.000Z' },
        { userId: 'c', createdAt: '2026-06-01T00:00:00.000Z' },
      ]),
    ).toEqual(['c', 'a', 'b']);

    const ninetyMinutes = '2026-06-01T14:30:00.000Z';
    const [solo] = buildCleanerPayLines({
      visits: [
        {
          visitId: 'solo',
          startsAt: start,
          endsAt: end,
          checkedInAt: start,
          completedAt: ninetyMinutes,
          assigneeUserIds: ['a'],
          basisCents: 0,
          tipCents: 0,
        },
      ],
      profiles: [
        {
          userId: 'a',
          payType: 'hourly',
          hourlyRateCents: 2500,
          flatPerJobCents: 0,
          commissionBps: 0,
        },
      ],
    });
    expect(solo?.hours).toBe(1.5);
    expect(solo?.hourlyCents).toBe(3750);
    expect(solo?.estimated).toBe(false);

    const shared = buildCleanerPayLines({
      visits: [
        {
          visitId: 'shared',
          startsAt: start,
          endsAt: end,
          checkedInAt: start,
          completedAt: end,
          assigneeUserIds: ['a', 'b'],
          basisCents: 10_000,
          tipCents: 1000,
        },
      ],
      profiles: [
        {
          userId: 'a',
          payType: 'per_job',
          hourlyRateCents: 0,
          flatPerJobCents: 4000,
          commissionBps: 0,
        },
        {
          userId: 'b',
          payType: 'commission',
          hourlyRateCents: 0,
          flatPerJobCents: 0,
          commissionBps: 1500,
        },
      ],
    });
    const sharedById = new Map(shared.map((line) => [line.userId, line]));
    expect(sharedById.get('a')?.flatCents).toBe(4000);
    expect(sharedById.get('a')?.tipCents).toBe(500);
    expect(sharedById.get('b')?.commissionCents).toBe(750);
    expect(sharedById.get('b')?.tipCents).toBe(500);
    expect(shared.reduce((sum, line) => sum + line.tipCents, 0)).toBe(1000);
  });

  it('blocks cleaner pay on Starter and allows Business and Pro', () => {
    expect(isReportEnabled('starter', 'cleaner-pay')).toBe(false);
    expect(isReportEnabled('business', 'cleaner-pay')).toBe(true);
    expect(isReportEnabled('pro', 'cleaner-pay')).toBe(true);
    expect(() => assertFeatureEnabled('starter', 'payrollExports')).toThrow(EntitlementGateError);
    expect(() => assertFeatureEnabled('business', 'payrollExports')).not.toThrow();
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
