import { describe, expect, it } from 'vitest';
import { parseInvoiceListStatus } from '@/lib/billing/invoiceListStatus';

describe('parseInvoiceListStatus', () => {
  it('accepts known invoice statuses and ignores other text', () => {
    expect(parseInvoiceListStatus('open')).toBe('open');
    expect(parseInvoiceListStatus('PAID')).toBe('paid');
    expect(parseInvoiceListStatus('overdue')).toBeNull();
    expect(parseInvoiceListStatus(undefined)).toBeNull();
  });
});
