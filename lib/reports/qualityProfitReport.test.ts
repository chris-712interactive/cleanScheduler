import { describe, expect, it } from 'vitest';
import { buildQualityReport, formatCloseRate, splitCents } from '@/lib/reports/qualityProfitReport';
import { isCalendarDate, resolveQualityDateRange } from '@/lib/reports/parseReportDateRange';
import { loadQualityProfitReport } from '@/lib/reports/loadQualityProfitReport';

describe('buildQualityReport', () => {
  it('puts close rate, revenue, refunds, complaints, and re-cleans on the client and cleaner', () => {
    const report = buildQualityReport({
      quotes: [
        { customerId: 'riley', status: 'accepted' },
        { customerId: 'riley', status: 'sent' },
        { customerId: 'casey', status: 'draft' },
      ],
      payments: [{ invoiceId: 'inv-1', amountCents: 10000, chargeId: 'ch_1' }],
      invoices: [{ id: 'inv-1', customerId: 'riley', visitId: 'visit-1' }],
      events: [
        { customerId: 'riley', cleanerUserId: 'drew', kind: 'complaint' },
        { customerId: 'riley', cleanerUserId: 'drew', kind: 'reclean' },
      ],
      refunds: [{ amountCents: 2500, chargeId: 'ch_1' }],
      assignees: [
        { visitId: 'visit-1', userId: 'drew' },
        { visitId: 'visit-1', userId: 'blake' },
      ],
      customerNames: { riley: 'Riley Example' },
      cleanerNames: { drew: 'Drew Cleaner', blake: 'Blake Admin' },
    });

    expect(report.quotesSent).toBe(2);
    expect(report.quotesAccepted).toBe(1);
    expect(formatCloseRate(report.closeRate)).toBe('50%');
    expect(report.revenueCents).toBe(10000);
    expect(report.refundCents).toBe(2500);
    expect(report.complaints).toBe(1);
    expect(report.recleans).toBe(1);
    expect(report.clients[0]).toMatchObject({
      label: 'Riley Example',
      revenueCents: 10000,
      refundCents: 2500,
      complaints: 1,
      recleans: 1,
      quotesSent: 2,
      quotesAccepted: 1,
    });
    expect(report.cleaners.map((row) => row.revenueCents).sort()).toEqual([5000, 5000]);
    expect(report.cleaners.find((row) => row.id === 'drew')).toMatchObject({
      complaints: 1,
      recleans: 1,
      refundCents: 1250,
      closeRate: null,
    });
    expect(report.clients.reduce((sum, row) => sum + row.refundCents, 0)).toBe(report.refundCents);
    expect(report.cleaners.reduce((sum, row) => sum + row.refundCents, 0)).toBe(report.refundCents);
  });

  it('keeps unattributed refunds on their own line and splits cents without losing a remainder', () => {
    expect(splitCents(100, 3)).toEqual([34, 33, 33]);
    expect(splitCents(100, 3).reduce((sum, part) => sum + part, 0)).toBe(100);

    const report = buildQualityReport({
      quotes: [],
      payments: [{ invoiceId: 'inv-1', amountCents: 100, chargeId: 'ch_in_range' }],
      invoices: [{ id: 'inv-1', customerId: 'riley', visitId: 'visit-1' }],
      events: [],
      refunds: [
        { amountCents: 40, chargeId: 'ch_in_range' },
        { amountCents: 15, chargeId: null },
        { amountCents: 10, chargeId: 'ch_other' },
      ],
      assignees: [
        { visitId: 'visit-1', userId: 'drew' },
        { visitId: 'visit-1', userId: 'blake' },
        { visitId: 'visit-1', userId: 'casey' },
      ],
      customerNames: { riley: 'Riley Example' },
      cleanerNames: { drew: 'Drew', blake: 'Blake', casey: 'Casey' },
    });

    expect(report.refundCents).toBe(65);
    expect(report.clients.find((row) => row.label === 'Unattributed')?.refundCents).toBe(25);
    expect(report.clients.reduce((sum, row) => sum + row.refundCents, 0)).toBe(65);
    expect(report.cleaners.find((row) => row.label === 'Unattributed')?.refundCents).toBe(25);
    expect(report.cleaners.reduce((sum, row) => sum + row.refundCents, 0)).toBe(65);
    const attributed = report.cleaners
      .filter((row) => row.id !== 'unattributed')
      .map((row) => row.refundCents)
      .sort((left, right) => right - left);
    expect(attributed).toEqual([14, 13, 13]);
  });

  it('averages ratings per assigned cleaner and lists recent low scores', () => {
    const report = buildQualityReport({
      quotes: [],
      payments: [],
      invoices: [],
      events: [],
      refunds: [],
      assignees: [
        { visitId: 'visit-1', userId: 'drew' },
        { visitId: 'visit-1', userId: 'blake' },
        { visitId: 'visit-2', userId: 'drew' },
      ],
      customerNames: { riley: 'Riley Example' },
      cleanerNames: { drew: 'Drew Cleaner', blake: 'Blake Admin' },
      lowScoreThreshold: 3,
      ratings: [
        {
          visitId: 'visit-1',
          customerId: 'riley',
          rating: 5,
          comment: null,
          createdAt: '2026-06-02T12:00:00.000Z',
        },
        {
          visitId: 'visit-2',
          customerId: 'riley',
          rating: 2,
          comment: 'Missed the baseboards',
          createdAt: '2026-06-03T12:00:00.000Z',
        },
      ],
    });
    expect(report.ratingCount).toBe(2);
    expect(report.ratingAverage).toBe(3.5);
    const drew = report.cleaners.find((row) => row.id === 'drew');
    const blake = report.cleaners.find((row) => row.id === 'blake');
    expect(drew).toMatchObject({ ratingCount: 2, ratingAverage: 3.5 });
    expect(blake).toMatchObject({ ratingCount: 1, ratingAverage: 5 });
    expect(report.lowRatings).toEqual([
      {
        visitId: 'visit-2',
        customerLabel: 'Riley Example',
        rating: 2,
        comment: 'Missed the baseboards',
        createdAt: '2026-06-03T12:00:00.000Z',
      },
    ]);
  });
});

describe('quality dates', () => {
  it('rejects a day that is not on the calendar and fills blank dates with 29 days', () => {
    expect(isCalendarDate('2026-02-31')).toBe(false);
    expect(isCalendarDate('2026-02-28')).toBe(true);
    const bad = resolveQualityDateRange(
      '2026-02-31',
      '2026-03-01',
      new Date('2026-06-15T12:00:00.000Z'),
    );
    expect(bad.error).toContain('real calendar date');
    const blank = resolveQualityDateRange('', '', new Date('2026-06-15T12:00:00.000Z'));
    expect(blank.error).toBeNull();
    expect(blank.from).toBe('2026-05-17');
    expect(blank.to).toBe('2026-06-15');
  });
});

describe('loadQualityProfitReport', () => {
  it('returns the query error instead of an empty report', async () => {
    const admin = {
      from() {
        const chain = {
          select() {
            return chain;
          },
          eq() {
            return chain;
          },
          is() {
            return chain;
          },
          neq() {
            return chain;
          },
          gte() {
            return chain;
          },
          lte() {
            return chain;
          },
          order() {
            return chain;
          },
          limit() {
            return chain;
          },
          gt() {
            return chain;
          },
          in() {
            return chain;
          },
          range() {
            return chain;
          },
          maybeSingle() {
            return Promise.resolve({
              data: null,
              error: { message: 'permission denied for table tenant_quotes' },
            });
          },
          then(resolve: (value: { data: null; error: { message: string } }) => void) {
            resolve({
              data: null,
              error: { message: 'permission denied for table tenant_quotes' },
            });
          },
        };
        return chain;
      },
    };
    const loaded = await loadQualityProfitReport(
      admin as never,
      'tenant-1',
      '2026-05-17T00:00:00.000Z',
      '2026-06-15T23:59:59.999Z',
    );
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.error).toContain('permission denied');
  });
});
