import { describe, expect, it, vi } from 'vitest';
import {
  invoiceSalesTaxCents,
  listQuickBooksTaxCodes,
  parseQuickBooksTaxCodes,
  planQuickBooksInvoiceTax,
  withBuiltinQuickBooksTaxCodes,
} from '@/lib/quickbooks/taxCodes';

describe('QuickBooks tax code list', () => {
  it('keeps active company codes and offers taxable and non-taxable choices', () => {
    const parsed = parseQuickBooksTaxCodes([
      { id: '5', name: 'California', taxable: true },
      { id: '5', name: 'Duplicate', taxable: true },
      { id: 'bad id', name: 'Nope', taxable: false },
      { id: '6', name: '  Exempt  ', taxable: false },
    ]);
    expect(withBuiltinQuickBooksTaxCodes(parsed)).toEqual([
      { id: 'TAX', name: 'Taxable', taxable: true },
      { id: 'NON', name: 'Non-taxable', taxable: false },
      { id: '5', name: 'California', taxable: true },
      { id: '6', name: 'Exempt', taxable: false },
    ]);
  });

  it('loads tax codes from the QuickBooks query response', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain('TaxCode');
      return new Response(
        JSON.stringify({
          QueryResponse: {
            TaxCode: [
              { Id: '5', Name: 'California', Active: true, Taxable: true },
              { Id: '8', Name: 'Old', Active: false, Taxable: true },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const codes = await listQuickBooksTaxCodes({
      environment: 'sandbox',
      realmId: '123',
      accessToken: 'token',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(codes.map((code) => code.id)).toEqual(['TAX', 'NON', '5']);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

describe('invoice sales tax', () => {
  const quote = {
    tax_mode: 'exclusive' as const,
    tax_rate_bps: 800,
    quote_discount_kind: 'none' as const,
    quote_discount_value: 0,
  };

  it('uses quote tax only when the computed total matches the invoice', () => {
    const lines = [
      { amount_cents: 10000, line_discount_kind: 'none' as const, line_discount_value: 0 },
    ];
    expect(invoiceSalesTaxCents({ invoiceAmountCents: 10800, quote, lines })).toBe(800);
    expect(invoiceSalesTaxCents({ invoiceAmountCents: 10000, quote, lines })).toBe(0);
    expect(invoiceSalesTaxCents({ invoiceAmountCents: 10800, quote, lines: [] })).toBe(0);
    expect(invoiceSalesTaxCents({ invoiceAmountCents: 10800, quote: null, lines })).toBe(0);
  });

  it('plans a taxed line, an untaxed line, and a missing code', () => {
    const known = ['TAX', 'NON'];
    expect(
      planQuickBooksInvoiceTax({
        totalCents: 10800,
        taxCents: 800,
        mapping: { taxableCodeId: 'TAX', nontaxableCodeId: 'NON', knownCodeIds: known },
      }),
    ).toMatchObject({ ok: true, plan: { lineCents: 10000, taxCodeId: 'TAX', totalTaxCents: 800 } });
    expect(
      planQuickBooksInvoiceTax({
        totalCents: 10000,
        taxCents: 0,
        mapping: { taxableCodeId: null, nontaxableCodeId: null, knownCodeIds: [] },
      }),
    ).toMatchObject({ ok: true, plan: { lineCents: 10000, taxCodeId: null, totalTaxCents: null } });
    expect(
      planQuickBooksInvoiceTax({
        totalCents: 10800,
        taxCents: 800,
        mapping: { taxableCodeId: null, nontaxableCodeId: null, knownCodeIds: known },
      }),
    ).toMatchObject({ ok: false });
  });
});
