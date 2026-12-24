import { describe, expect, it } from 'vitest';
import {
  customerIdsInRebookingWindow,
  normalizeRebookingWindow,
  REBOOKING_MAX_DAYS,
  REBOOKING_MIN_DAYS,
  type RebookingVisit,
} from '@/lib/campaigns/rebookingAudience';

const NOW = new Date('2026-06-15T15:00:00.000Z');

function visit(
  customerId: string,
  daysAgo: number,
  overrides: Partial<RebookingVisit> = {},
): RebookingVisit {
  return {
    customerId,
    startsAt: new Date(NOW.getTime() - daysAgo * 24 * 60 * 60 * 1000).toISOString(),
    status: 'completed',
    visitPurpose: 'service',
    ...overrides,
  };
}

describe('customerIdsInRebookingWindow', () => {
  it('includes a one-time client whose only visit was 45 days ago', () => {
    const ids = customerIdsInRebookingWindow({
      visits: [visit('one-time', 45)],
      activeRecurringCustomerIds: [],
      now: NOW,
    });
    expect([...ids]).toEqual(['one-time']);
  });

  it('includes the inclusive 30-day and 60-day edges', () => {
    const ids = customerIdsInRebookingWindow({
      visits: [visit('min-edge', REBOOKING_MIN_DAYS), visit('max-edge', REBOOKING_MAX_DAYS)],
      activeRecurringCustomerIds: [],
      now: NOW,
    });
    expect(ids.has('min-edge')).toBe(true);
    expect(ids.has('max-edge')).toBe(true);
  });

  it('excludes visits newer than 30 days or older than 60 days', () => {
    const ids = customerIdsInRebookingWindow({
      visits: [visit('too-soon', 29), visit('too-late', 61)],
      activeRecurringCustomerIds: [],
      now: NOW,
    });
    expect(ids.size).toBe(0);
  });

  it('excludes a client who booked again', () => {
    const ids = customerIdsInRebookingWindow({
      visits: [visit('repeat', 45), visit('repeat', 10)],
      activeRecurringCustomerIds: [],
      now: NOW,
    });
    expect(ids.has('repeat')).toBe(false);
  });

  it('excludes a client with a later scheduled visit', () => {
    const ids = customerIdsInRebookingWindow({
      visits: [visit('upcoming', 40), visit('upcoming', -7, { status: 'scheduled' })],
      activeRecurringCustomerIds: [],
      now: NOW,
    });
    expect(ids.has('upcoming')).toBe(false);
  });

  it('ignores cancelled visits and consultations', () => {
    const ids = customerIdsInRebookingWindow({
      visits: [
        visit('kept', 40),
        visit('kept', 12, { status: 'cancelled' }),
        visit('consult-only', 40, { visitPurpose: 'consultation' }),
      ],
      activeRecurringCustomerIds: [],
      now: NOW,
    });
    expect(ids.has('kept')).toBe(true);
    expect(ids.has('consult-only')).toBe(false);
  });

  it('excludes a client with an active repeating series', () => {
    const ids = customerIdsInRebookingWindow({
      visits: [visit('series', 45)],
      activeRecurringCustomerIds: ['series'],
      now: NOW,
    });
    expect(ids.has('series')).toBe(false);
  });
});

describe('normalizeRebookingWindow', () => {
  it('falls back to 30–60 when the stored window is invalid', () => {
    expect(normalizeRebookingWindow(90, 30)).toEqual({
      minDays: REBOOKING_MIN_DAYS,
      maxDays: REBOOKING_MAX_DAYS,
    });
  });
});
