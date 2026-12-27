import { describe, expect, it } from 'vitest';
import { formatInvoiceDueDate } from './invoiceCalendarDate';

describe('formatInvoiceDueDate', () => {
  it('formats a date-only value without shifting the calendar day', () => {
    expect(formatInvoiceDueDate('2026-04-12', 'America/New_York')).toBe('Apr 12, 2026');
  });

  it('formats a timestamp in the workspace timezone', () => {
    expect(formatInvoiceDueDate('2026-04-12T03:00:00.000Z', 'America/New_York')).toBe(
      'Apr 11, 2026',
    );
  });
});
