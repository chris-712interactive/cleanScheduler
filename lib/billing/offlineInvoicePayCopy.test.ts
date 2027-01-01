import { describe, expect, it } from 'vitest';
import { offlineInvoicePayInstructions } from '@/lib/billing/offlineInvoicePayCopy';

describe('offlineInvoicePayInstructions', () => {
  it('lists accepted methods when card pay is off', () => {
    expect(
      offlineInvoicePayInstructions({
        companyName: 'Spectacular Clean',
        methods: ['cash', 'check', 'zelle'],
      }),
    ).toContain('Cash, Check or Zelle');
  });

  it('falls back to a generic line when no methods are stored', () => {
    expect(
      offlineInvoicePayInstructions({ companyName: 'Spectacular Clean', methods: [] }),
    ).toMatch(/Pay Spectacular Clean/);
  });
});
