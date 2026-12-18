import { describe, expect, it } from 'vitest';
import {
  combinedAmountDueByCurrency,
  openInvoiceBalanceCents,
  type InvoiceAmountSource,
} from '@/lib/customer/combinedAmountDue';

function invoice(
  partial: Partial<InvoiceAmountSource> & Pick<InvoiceAmountSource, 'status'>,
): InvoiceAmountSource {
  return {
    currency: 'usd',
    amountCents: 0,
    amountPaidCents: 0,
    ...partial,
  };
}

describe('combinedAmountDueByCurrency', () => {
  it('returns nothing when every balance is zero', () => {
    expect(
      combinedAmountDueByCurrency([
        invoice({ status: 'open', amountCents: 0, amountPaidCents: 0 }),
        invoice({ status: 'open', amountCents: 4000, amountPaidCents: 4000 }),
        invoice({ status: 'paid', amountCents: 9000, amountPaidCents: 9000 }),
      ]),
    ).toEqual([]);
  });

  it('sums open balances from more than one cleaning company in one currency', () => {
    const companyA = invoice({ status: 'open', amountCents: 12000, amountPaidCents: 0 });
    const companyB = invoice({ status: 'open', amountCents: 8000, amountPaidCents: 2000 });
    expect(combinedAmountDueByCurrency([companyA, companyB])).toEqual([
      { currency: 'usd', amountCents: 18000 },
    ]);
  });

  it('counts a partial payment as the unpaid remainder', () => {
    expect(
      openInvoiceBalanceCents(
        invoice({ status: 'open', amountCents: 15000, amountPaidCents: 4000 }),
      ),
    ).toBe(11000);
    expect(
      combinedAmountDueByCurrency([
        invoice({ status: 'draft', amountCents: 5000, amountPaidCents: 1000 }),
        invoice({ status: 'open', amountCents: 15000, amountPaidCents: 4000 }),
      ]),
    ).toEqual([{ currency: 'usd', amountCents: 15000 }]);
  });

  it('leaves out void and paid invoices even when they still show a remainder', () => {
    expect(
      combinedAmountDueByCurrency([
        invoice({ status: 'void', amountCents: 20000, amountPaidCents: 0 }),
        invoice({ status: 'paid', amountCents: 9000, amountPaidCents: 0 }),
        invoice({ status: 'open', amountCents: 3000, amountPaidCents: 0, currency: 'usd' }),
      ]),
    ).toEqual([{ currency: 'usd', amountCents: 3000 }]);
  });

  it('splits mixed currencies and folds letter case into one code', () => {
    expect(
      combinedAmountDueByCurrency([
        invoice({ status: 'open', amountCents: 1000, currency: 'USD' }),
        invoice({ status: 'open', amountCents: 2500, currency: 'cad' }),
        invoice({ status: 'open', amountCents: 500, currency: 'usd' }),
      ]),
    ).toEqual([
      { currency: 'cad', amountCents: 2500 },
      { currency: 'usd', amountCents: 1500 },
    ]);
  });
});
