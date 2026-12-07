import { describe, expect, it } from 'vitest';
import { buildQualityReport, formatCloseRate } from '@/lib/reports/qualityProfitReport';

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
  });
});
