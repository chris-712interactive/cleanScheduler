/** Shown when Stripe Tax is on and the charge is not known until checkout. */
export const PLATFORM_TAX_CHECKOUT_LINE = 'Calculated at checkout';

export interface PlatformPriceLine {
  key: string;
  value: string;
}

/**
 * Pre-tax catalog amount plus a separate tax line.
 * Returns nothing when automatic tax is off, so list prices stay a single figure.
 */
export function platformPriceLines(subtotal: string, automaticTax: boolean): PlatformPriceLine[] {
  if (!automaticTax) return [];
  return [
    { key: 'Subtotal', value: subtotal },
    { key: 'Tax', value: PLATFORM_TAX_CHECKOUT_LINE },
  ];
}

export interface StripeTaxMoney {
  subtotalCents: number | null | undefined;
  taxCents: number | null | undefined;
  totalCents: number | null | undefined;
}

/**
 * Splits a Stripe total into subtotal, tax, and total lines.
 * Used for platform subscription and text-pack amounts, not customer cleaning invoices.
 */
export function stripeTaxAmountLines(
  money: StripeTaxMoney,
  formatCents: (cents: number) => string,
): PlatformPriceLine[] {
  const subtotal = money.subtotalCents;
  const tax = money.taxCents;
  const total = money.totalCents;
  if (subtotal == null || tax == null || total == null) return [];
  if (subtotal < 0 || tax < 0 || total < 0) return [];
  return [
    { key: 'Subtotal', value: formatCents(subtotal) },
    { key: 'Tax', value: formatCents(tax) },
    { key: 'Total', value: formatCents(total) },
  ];
}
