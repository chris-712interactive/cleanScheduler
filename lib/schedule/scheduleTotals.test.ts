import { describe, expect, it } from 'vitest';
import { formatScheduledHours, summarizeScheduleVisits } from '@/lib/schedule/scheduleTotals';
import { formatUsdFromCents } from '@/lib/format/money';

describe('schedule totals', () => {
  it('sums duration and price for visits that are not canceled', () => {
    const totals = summarizeScheduleVisits([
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
    ]);

    expect(totals.visitCount).toBe(3);
    expect(totals.scheduledMinutes).toBe(150);
    expect(totals.expectedRevenueCents).toBe(23000);
    expect(formatScheduledHours(totals.scheduledMinutes)).toBe('2 hr 30 min');
    expect(formatUsdFromCents(totals.expectedRevenueCents)).toBe('$230.00');
  });

  it('treats a blank day as zero hours and zero revenue', () => {
    const totals = summarizeScheduleVisits([]);
    expect(totals).toEqual({ visitCount: 0, scheduledMinutes: 0, expectedRevenueCents: 0 });
    expect(formatScheduledHours(0)).toBe('0 hr');
    expect(formatUsdFromCents(0)).toBe('$0.00');
  });
});
