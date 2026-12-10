import { describe, expect, it } from 'vitest';
import {
  canEditRecurringVisitFromSchedule,
  visitWindowHours,
} from '@/lib/schedule/scheduleRecurringEdit';

const recurring = {
  canManage: true,
  status: 'scheduled' as const,
  checkedInAt: null,
  recurringRuleId: 'rule-1',
};

describe('canEditRecurringVisitFromSchedule', () => {
  it('allows an owner or admin on a scheduled series visit', () => {
    expect(canEditRecurringVisitFromSchedule(recurring)).toBe(true);
  });

  it('hides edit for one-off visits, field staff, checked-in, and finished visits', () => {
    expect(canEditRecurringVisitFromSchedule({ ...recurring, recurringRuleId: null })).toBe(false);
    expect(canEditRecurringVisitFromSchedule({ ...recurring, canManage: false })).toBe(false);
    expect(
      canEditRecurringVisitFromSchedule({ ...recurring, checkedInAt: '2026-06-01T18:00:00.000Z' }),
    ).toBe(false);
    expect(canEditRecurringVisitFromSchedule({ ...recurring, status: 'completed' })).toBe(false);
    expect(canEditRecurringVisitFromSchedule({ ...recurring, status: 'cancelled' })).toBe(false);
  });
});

describe('visitWindowHours', () => {
  it('uses the saved window and falls back when the window is empty', () => {
    expect(visitWindowHours('2026-06-01T22:00:00.000Z', '2026-06-01T23:00:00.000Z')).toBe(1);
    expect(visitWindowHours('2026-06-01T22:00:00.000Z', '2026-06-01T22:00:00.000Z')).toBe(2);
    expect(visitWindowHours('not-a-date', 'also-not')).toBe(2);
  });
});
