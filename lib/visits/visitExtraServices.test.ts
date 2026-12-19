import { describe, expect, it } from 'vitest';
import {
  billedCentsAfterExtraSelection,
  extraServicesFromQuoteLines,
  extrasIncludedInJobPrice,
  invoiceLineItemsForCompletion,
  invoiceLineItemsTotalCents,
  parseSelectedExtraServiceIds,
  type QuoteLineForExtras,
  type QuotePricingForExtras,
} from './visitExtraServices';

function line(
  partial: Partial<QuoteLineForExtras> & Pick<QuoteLineForExtras, 'id' | 'service_label'>,
): QuoteLineForExtras {
  return {
    display_title: null,
    frequency: 'one_time',
    amount_cents: 1000,
    line_discount_kind: 'none',
    line_discount_value: 0,
    service_template_id: null,
    sort_order: 0,
    ...partial,
  };
}

describe('visit extra services', () => {
  const weekly = line({
    id: 'line-base',
    service_label: 'Standard clean',
    frequency: 'weekly',
    amount_cents: 12000,
    sort_order: 0,
  });
  const oven = line({
    id: 'line-oven',
    service_label: 'Inside oven',
    amount_cents: 4500,
    sort_order: 1,
  });
  const fridge = line({
    id: 'line-fridge',
    service_label: 'Inside fridge',
    amount_cents: 3500,
    sort_order: 2,
  });

  it('treats quote add-on lines as extra services and leaves the base clean off the checklist', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    expect(extras.map((extra) => extra.label)).toEqual(['Inside oven', 'Inside fridge']);
    expect(extras.map((extra) => extra.amountCents)).toEqual([4500, 3500]);
  });

  it('uses a discounted line amount for the extra service total', () => {
    const discounted = line({
      id: 'line-oven',
      service_label: 'Inside oven',
      amount_cents: 4500,
      line_discount_kind: 'fixed_cents',
      line_discount_value: 500,
    });
    const extras = extraServicesFromQuoteLines([weekly, discounted], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    expect(extras).toEqual([{ id: 'line-oven', label: 'Inside oven', amountCents: 4000 }]);
  });

  it('defaults to every extra when the completion form did not submit a selection', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    expect(parseSelectedExtraServiceIds([], extras, false)).toEqual({
      ids: ['line-oven', 'line-fridge'],
    });
  });

  it('rejects an extra service id that is not on this job', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    expect(parseSelectedExtraServiceIds(['line-other'], extras, true)).toEqual({
      error: 'One of the selected extra services is not on this job.',
    });
  });

  it('subtracts an unchecked extra from a job priced at the quote total', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    expect(
      extrasIncludedInJobPrice({
        jobPriceCents: 20000,
        extraServices: extras,
        quoteAmountCents: 20000,
        primaryLineAmountCents: null,
      }),
    ).toBe(true);

    const billed = billedCentsAfterExtraSelection({
      jobPriceCents: 20000,
      extraServices: extras,
      selectedIds: ['line-oven'],
      extrasIncluded: true,
      quote: {
        amount_cents: 20000,
        tax_mode: 'none',
        tax_rate_bps: 0,
        quote_discount_kind: 'none',
        quote_discount_value: 0,
      },
      lines: [weekly, oven, fridge],
    });
    expect(billed).toEqual({
      billedCents: 16500,
      appliedExtras: [{ id: 'line-oven', label: 'Inside oven', amountCents: 4500 }],
    });
  });

  it('keeps the office job price when extras were not included in that price', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven], {
      visitQuoteLineItemId: 'line-base',
      templateKindById: new Map(),
    });
    expect(
      extrasIncludedInJobPrice({
        jobPriceCents: 12000,
        extraServices: extras,
        quoteAmountCents: 16500,
        primaryLineAmountCents: 12000,
      }),
    ).toBe(false);
    expect(
      billedCentsAfterExtraSelection({
        jobPriceCents: 12000,
        extraServices: extras,
        selectedIds: ['line-oven'],
        extrasIncluded: false,
        quote: null,
        lines: [weekly, oven],
      }),
    ).toEqual({
      billedCents: 12000,
      appliedExtras: [{ id: 'line-oven', label: 'Inside oven', amountCents: 4500 }],
    });
  });

  const taxedQuote: QuotePricingForExtras = {
    amount_cents: 22000,
    tax_mode: 'exclusive',
    tax_rate_bps: 1000,
    quote_discount_kind: 'none',
    quote_discount_value: 0,
  };
  const discountedQuote: QuotePricingForExtras = {
    amount_cents: 18000,
    tax_mode: 'none',
    tax_rate_bps: 0,
    quote_discount_kind: 'percent',
    quote_discount_value: 1000,
  };

  it('recomputes a taxed quote total with computeQuoteTotals when an extra is unchecked', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    const billed = billedCentsAfterExtraSelection({
      jobPriceCents: 22000,
      extraServices: extras,
      selectedIds: ['line-oven'],
      extrasIncluded: true,
      quote: taxedQuote,
      lines: [weekly, oven, fridge],
    });
    expect(billed).toEqual({
      billedCents: 18150,
      appliedExtras: [{ id: 'line-oven', label: 'Inside oven', amountCents: 4500 }],
    });
  });

  it('recomputes a discounted quote total with computeQuoteTotals when an extra is unchecked', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    const billed = billedCentsAfterExtraSelection({
      jobPriceCents: 18000,
      extraServices: extras,
      selectedIds: ['line-oven'],
      extrasIncluded: true,
      quote: discountedQuote,
      lines: [weekly, oven, fridge],
    });
    expect(billed).toEqual({
      billedCents: 14850,
      appliedExtras: [{ id: 'line-oven', label: 'Inside oven', amountCents: 4500 }],
    });
  });

  it('does not apply inclusive tax because quotes only support exclusive tax', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    const billed = billedCentsAfterExtraSelection({
      jobPriceCents: 20000,
      extraServices: extras,
      selectedIds: ['line-oven'],
      extrasIncluded: true,
      quote: {
        amount_cents: 20000,
        tax_mode: 'none',
        tax_rate_bps: 1000,
        quote_discount_kind: 'none',
        quote_discount_value: 0,
      },
      lines: [weekly, oven, fridge],
    });
    expect(billed).toEqual({
      billedCents: 16500,
      appliedExtras: [{ id: 'line-oven', label: 'Inside oven', amountCents: 4500 }],
    });
  });

  it('builds invoice line items from the base clean and only the applied extras', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    expect(
      invoiceLineItemsForCompletion({
        visitTitle: 'Weekly clean',
        billedCents: 16500,
        extraServices: extras,
        appliedExtras: extras.filter((extra) => extra.id === 'line-oven'),
        extrasIncluded: true,
        lines: [weekly, oven, fridge],
      }),
    ).toEqual([
      {
        label: 'Standard clean',
        amountCents: 12000,
        kind: 'base',
        quoteLineItemId: 'line-base',
      },
      {
        label: 'Inside oven',
        amountCents: 4500,
        kind: 'extra',
        quoteLineItemId: 'line-oven',
      },
    ]);
  });

  it('adds tax so invoice lines reconcile with a taxed completion total', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    const items = invoiceLineItemsForCompletion({
      visitTitle: 'Weekly clean',
      billedCents: 18150,
      extraServices: extras,
      appliedExtras: extras.filter((extra) => extra.id === 'line-oven'),
      extrasIncluded: true,
      lines: [weekly, oven, fridge],
      quote: taxedQuote,
    });
    expect(items).toEqual([
      {
        label: 'Standard clean',
        amountCents: 12000,
        kind: 'base',
        quoteLineItemId: 'line-base',
      },
      {
        label: 'Inside oven',
        amountCents: 4500,
        kind: 'extra',
        quoteLineItemId: 'line-oven',
      },
      { label: 'Tax', amountCents: 1650, kind: 'tax' },
    ]);
    expect(invoiceLineItemsTotalCents(items)).toBe(18150);
  });

  it('adds a quote discount so invoice lines reconcile with a discounted completion total', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: null,
      templateKindById: new Map(),
    });
    const items = invoiceLineItemsForCompletion({
      visitTitle: 'Weekly clean',
      billedCents: 14850,
      extraServices: extras,
      appliedExtras: extras.filter((extra) => extra.id === 'line-oven'),
      extrasIncluded: true,
      lines: [weekly, oven, fridge],
      quote: discountedQuote,
    });
    expect(items).toEqual([
      {
        label: 'Standard clean',
        amountCents: 12000,
        kind: 'base',
        quoteLineItemId: 'line-base',
      },
      {
        label: 'Inside oven',
        amountCents: 4500,
        kind: 'extra',
        quoteLineItemId: 'line-oven',
      },
      { label: 'Quote discount', amountCents: -1650, kind: 'discount' },
    ]);
    expect(invoiceLineItemsTotalCents(items)).toBe(14850);
  });

  it('keeps invoice lines equal to a base-only visit price when extras stay checked', () => {
    const extras = extraServicesFromQuoteLines([weekly, oven, fridge], {
      visitQuoteLineItemId: 'line-base',
      templateKindById: new Map(),
    });
    const items = invoiceLineItemsForCompletion({
      visitTitle: 'Weekly clean',
      billedCents: 12000,
      extraServices: extras,
      appliedExtras: extras,
      extrasIncluded: false,
      lines: [weekly, oven, fridge],
      quote: {
        amount_cents: 20000,
        tax_mode: 'none',
        tax_rate_bps: 0,
        quote_discount_kind: 'none',
        quote_discount_value: 0,
      },
    });
    expect(items).toEqual([{ label: 'Weekly clean', amountCents: 12000, kind: 'base' }]);
    expect(invoiceLineItemsTotalCents(items)).toBe(12000);
  });
});
